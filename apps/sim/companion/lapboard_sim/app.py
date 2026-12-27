"""The companion's window (Tk) and tray icon (pystray, optional). Three tabs: Status (pairing,
the sim connection, recording, last lap), Sessions (the upload queue; push other laps' video,
retry), Settings (server, capture backend, quality, upload policy). Closing the window keeps it
running in the tray where there is one."""
import os
import queue
import threading
import tkinter as tk
import webbrowser
from tkinter import messagebox, ttk

from . import VERSION, config
from .api import ApiError, Offline
from .capture import describe
from .service import Companion

BG = "#0b0d10"
FG = "#e9e6df"
DIM = "#8c939c"
ACCENT = "#3b82f6"


def fmt_lap(s):
    if s is None:
        return "—"
    m = int(s // 60)
    return f"{m}:{s - m * 60:06.3f}"


class App:
    def __init__(self, settings: config.Settings):
        self.s = settings
        self.ui_q: queue.Queue = queue.Queue()
        self.comp = Companion(settings, log=lambda line: self.ui_q.put(("log", line)))
        self.comp.listeners.append(lambda: self.ui_q.put(("refresh", None)))
        self.root = tk.Tk()
        self.root.title(f"Lapboard Sim {VERSION}")
        self.root.geometry("620x520")
        self.root.minsize(520, 420)
        self.root.configure(bg=BG)
        self._style()
        self._build()
        self.tray = None
        self.root.protocol("WM_DELETE_WINDOW", self.on_close)
        self.comp.start()
        self._start_tray()
        self.root.after(300, self.pump)
        if self.s.check_updates:
            threading.Thread(target=self.comp.check_update, daemon=True).start()

    # -------------------------------------------------------------- look
    def _style(self):
        st = ttk.Style(self.root)
        try:
            st.theme_use("clam")
        except tk.TclError:
            pass
        st.configure(".", background=BG, foreground=FG, fieldbackground="#15181d", bordercolor="#2a2f36")
        st.configure("TNotebook", background=BG, borderwidth=0)
        st.configure("TNotebook.Tab", background="#15181d", foreground=DIM, padding=(14, 6))
        st.map("TNotebook.Tab", background=[("selected", "#1d2128")], foreground=[("selected", FG)])
        st.configure("TButton", background="#1d2128", foreground=FG, padding=(10, 5))
        st.map("TButton", background=[("active", "#272c34")])
        st.configure("Accent.TButton", background=ACCENT, foreground="#ffffff")
        st.configure("Dim.TLabel", foreground=DIM)
        st.configure("Banner.TFrame", background="#1e3a5f")
        st.configure("Banner.TLabel", background="#1e3a5f", foreground="#ffffff")
        st.configure("Warn.TLabel", foreground="#f5a524")
        st.configure("Big.TLabel", font=("TkDefaultFont", 22, "bold"))
        st.configure("Treeview", background="#15181d", foreground=FG, rowheight=24)
        st.configure("Treeview.Heading", background="#1d2128", foreground=DIM)

    def _build(self):
        # a newer release (updater.py): shown above the tabs until the window closes
        self.banner = ttk.Frame(self.root, style="Banner.TFrame", padding=(10, 6))
        self.lbl_banner = ttk.Label(self.banner, text="", style="Banner.TLabel")
        self.lbl_banner.pack(side="left")
        ttk.Button(self.banner, text="Download", style="Accent.TButton", command=self.open_update).pack(side="right")
        self._banner_shown = False
        nb = ttk.Notebook(self.root)
        nb.pack(fill="both", expand=True, padx=10, pady=10)
        self.nb = nb
        self.tab_status = ttk.Frame(nb, padding=14)
        self.tab_sessions = ttk.Frame(nb, padding=10)
        self.tab_settings = ttk.Frame(nb, padding=14)
        nb.add(self.tab_status, text="Status")
        nb.add(self.tab_sessions, text="Sessions")
        nb.add(self.tab_settings, text="Settings")
        self._build_status()
        self._build_sessions()
        self._build_settings()

    def _build_status(self):
        f = self.tab_status
        self.lbl_pair = ttk.Label(f, text="")
        self.lbl_pair.grid(row=0, column=0, sticky="w")
        pf = ttk.Frame(f)
        pf.grid(row=1, column=0, sticky="ew", pady=(6, 14))
        ttk.Label(pf, text="Server").grid(row=0, column=0, sticky="w")
        self.ent_server = ttk.Entry(pf, width=34)
        self.ent_server.insert(0, self.s.server)
        self.ent_server.grid(row=0, column=1, padx=6)
        ttk.Label(pf, text="Code").grid(row=1, column=0, sticky="w", pady=4)
        self.ent_code = ttk.Entry(pf, width=12)
        self.ent_code.grid(row=1, column=1, sticky="w", padx=6)
        self.btn_pair = ttk.Button(pf, text="Pair", style="Accent.TButton", command=self.do_pair)
        self.btn_pair.grid(row=1, column=1, sticky="e")
        self.pair_frame = pf
        self.lbl_hint = ttk.Label(f, text="Get a code on the website: Settings → Devices → Pair a sim PC.", style="Dim.TLabel")
        self.lbl_hint.grid(row=2, column=0, sticky="w")
        ttk.Separator(f).grid(row=3, column=0, sticky="ew", pady=12)
        self.lbl_sim = ttk.Label(f, text="Waiting for Assetto Corsa…")
        self.lbl_sim.grid(row=4, column=0, sticky="w")
        self.lbl_rec = ttk.Label(f, text="", style="Dim.TLabel")
        self.lbl_rec.grid(row=5, column=0, sticky="w", pady=(2, 10))
        # the in-game app and the companion are from different releases
        self.lbl_ver = ttk.Label(f, text="", style="Warn.TLabel", wraplength=560, justify="left")
        self.lbl_ver.grid(row=6, column=0, sticky="w", pady=(0, 10))
        self.lbl_ver.grid_remove()
        ttk.Label(f, text="Last lap", style="Dim.TLabel").grid(row=7, column=0, sticky="w")
        self.lbl_lap = ttk.Label(f, text="—", style="Big.TLabel")
        self.lbl_lap.grid(row=8, column=0, sticky="w")
        self.btn_star = ttk.Button(f, text="★ Keep last lap's video", command=self.star_last)
        self.btn_star.grid(row=9, column=0, sticky="w", pady=8)
        self.txt_log = tk.Text(f, height=7, bg="#15181d", fg=DIM, bd=0, highlightthickness=0, wrap="word", font=("TkFixedFont", 9))
        self.txt_log.grid(row=10, column=0, sticky="nsew", pady=(10, 0))
        f.columnconfigure(0, weight=1)
        f.rowconfigure(10, weight=1)

    def _build_sessions(self):
        f = self.tab_sessions
        cols = ("when", "what", "status")
        tv = ttk.Treeview(f, columns=cols, show="headings", height=12)
        for c, w, t in (("when", 150, "Session"), ("what", 250, "Track · car"), ("status", 160, "Upload")):
            tv.heading(c, text=t)
            tv.column(c, width=w, anchor="w")
        tv.pack(fill="both", expand=True)
        self.tv = tv
        bar = ttk.Frame(f)
        bar.pack(fill="x", pady=(8, 0))
        ttk.Button(bar, text="Open on Lapboard", command=self.open_selected).pack(side="left")
        ttk.Button(bar, text="Push laps…", command=self.push_selected).pack(side="left", padx=6)
        ttk.Button(bar, text="Retry", command=self.retry_selected).pack(side="left")
        ttk.Button(bar, text="Open folder", command=lambda: self.open_path(config.app_dir())).pack(side="right")

    def _build_settings(self):
        f = self.tab_settings
        r = 0

        def row(label, widget, hint=""):
            nonlocal r
            ttk.Label(f, text=label).grid(row=r, column=0, sticky="w", pady=4)
            widget.grid(row=r, column=1, sticky="w", padx=8)
            if hint:
                ttk.Label(f, text=hint, style="Dim.TLabel").grid(row=r, column=2, sticky="w")
            r += 1

        self.v_capture = tk.StringVar(value=self.s.capture)
        avail = describe(self.s)
        names = ["auto"] + [n for n, _ok, _w in avail]
        row("Video capture", ttk.Combobox(f, textvariable=self.v_capture, values=names, state="readonly", width=12),
            ", ".join(f"{n}: {'ok' if ok else 'no'}" for n, ok, _w in avail if n != "none"))
        self.v_target = tk.StringVar(value=self.s.capture_target)
        row("Monitor", ttk.Entry(f, textvariable=self.v_target, width=14), "auto = the monitor the game is on; or a name (DP-1, DISPLAY2)")
        self.v_res = tk.StringVar(value=str(self.s.resolution))
        row("Resolution", ttk.Combobox(f, textvariable=self.v_res, values=["720", "1080"], state="readonly", width=6))
        self.v_fps = tk.StringVar(value=str(self.s.fps))
        row("Frame rate", ttk.Combobox(f, textvariable=self.v_fps, values=["30", "60"], state="readonly", width=6))
        self.v_upload = tk.StringVar(value=self.s.upload)
        row("Upload video of", ttk.Combobox(f, textvariable=self.v_upload, values=["auto", "best", "all", "none"], state="readonly", width=6),
            "auto = as set on the website; best = best lap, new PBs, starred")
        self.v_keep = tk.StringVar(value=str(self.s.keep_days))
        row("Keep local video (days)", ttk.Entry(f, textvariable=self.v_keep, width=6))
        self.v_obs = tk.StringVar(value=self.s.obs_url)
        row("OBS websocket", ttk.Entry(f, textvariable=self.v_obs, width=24))
        self.v_obspw = tk.StringVar(value=self.s.obs_password)
        row("OBS password", ttk.Entry(f, textvariable=self.v_obspw, width=24, show="•"))
        self.v_audio = tk.BooleanVar(value=self.s.audio)
        row("Game audio", ttk.Checkbutton(f, variable=self.v_audio), "everything the PC plays, voice chat too (gsr, ddagrab)")
        ttk.Button(f, text="Save", style="Accent.TButton", command=self.save_settings).grid(row=r, column=1, sticky="w", padx=8, pady=12)
        ttk.Label(f, text="Only the sim's monitor is recorded, and only while a session runs. Notifications on that\nmonitor are recorded too.",
                  style="Dim.TLabel").grid(row=r + 1, column=0, columnspan=3, sticky="w")

    # -------------------------------------------------------------- actions
    def do_pair(self):
        server, code = self.ent_server.get().strip(), self.ent_code.get().strip()
        if not code:
            return
        self.btn_pair.state(["disabled"])

        def go():
            try:
                name = self.comp.pair(server, code)
                self.ui_q.put(("info", f"Paired as {name}."))
            except (ApiError, Offline) as e:
                self.ui_q.put(("error", str(e)))
            self.ui_q.put(("refresh", None))

        threading.Thread(target=go, daemon=True).start()

    def star_last(self):
        cur = self.comp.recorder.cur
        if cur and cur.laps:
            cur.laps[-1].starred = True
            self.comp.log(f"starred lap {cur.laps[-1].num}")

    def selected(self):
        sel = self.tv.selection()
        return sel[0] if sel else None

    def open_selected(self):
        n = self.selected()
        m = next((x for x in self.comp.queue.items() if x["name"] == n), None)
        if m and m.get("url"):
            webbrowser.open(self.s.server + m["url"].replace("/sessions/", "/sim/sessions/"))

    def retry_selected(self):
        n = self.selected()
        if n:
            self.comp.queue.retry(n)

    def push_selected(self):
        n = self.selected()
        m = next((x for x in self.comp.queue.items() if x["name"] == n), None)
        if not m:
            return
        laps = (m.get("meta") or {}).get("laps") or []
        have = set((m.get("meta") or {}).get("clips") or [])
        win = tk.Toplevel(self.root, bg=BG)
        win.title("Push lap video")
        vars_ = []
        for l in laps:
            v = tk.BooleanVar(value=l["num"] in have)
            vars_.append((l["num"], v))
            ttk.Checkbutton(win, text=f"Lap {l['num']}  {fmt_lap(l['timeS'])}{'' if l.get('valid', True) else '  (invalid)'}", variable=v).pack(anchor="w", padx=12, pady=2)

        def go():
            nums = [k for k, v in vars_ if v.get()]
            win.destroy()

            def work():
                try:
                    self.comp.push_laps(n, nums)
                except Exception as e:
                    self.ui_q.put(("error", str(e)))

            threading.Thread(target=work, daemon=True).start()

        ttk.Button(win, text="Upload these laps", style="Accent.TButton", command=go).pack(pady=10)

    def save_settings(self):
        s = self.s
        s.capture = self.v_capture.get()
        s.capture_target = self.v_target.get().strip() or "auto"
        s.resolution = int(self.v_res.get())
        s.fps = int(self.v_fps.get())
        s.upload = self.v_upload.get()
        try:
            s.keep_days = max(1, int(self.v_keep.get()))
        except ValueError:
            pass
        s.obs_url = self.v_obs.get().strip()
        s.obs_password = self.v_obspw.get()
        s.audio = bool(self.v_audio.get())
        config.save(s)
        self.comp.queue.keep_days = s.keep_days
        messagebox.showinfo("Lapboard Sim", "Saved. Video settings apply from the next session.")

    def open_path(self, p):
        if os.name == "nt":
            os.startfile(p)  # noqa: S606
        else:
            webbrowser.open("file://" + p)

    def open_update(self):
        u = self.comp.update_info
        if u and u.get("url"):
            webbrowser.open(u["url"])

    # -------------------------------------------------------------- refresh loop
    def pump(self):
        changed = False
        try:
            while True:
                kind, v = self.ui_q.get_nowait()
                if kind == "log":
                    self.txt_log.insert("end", v + "\n")
                    self.txt_log.see("end")
                elif kind == "error":
                    messagebox.showerror("Lapboard Sim", v)
                elif kind == "info":
                    messagebox.showinfo("Lapboard Sim", v)
                changed = True
        except queue.Empty:
            pass
        if changed or True:
            self.refresh()
        self.root.after(500, self.pump)

    def refresh(self):
        c = self.comp
        if c.update_info and not self._banner_shown:
            self._banner_shown = True
            self.lbl_banner.configure(text=f"Lapboard Sim {c.update_info['version']} is available (you have {VERSION}).")
            self.banner.pack(fill="x", side="top", before=self.nb)
        if c.version_warning:
            self.lbl_ver.configure(text="⚠ " + c.version_warning)
            self.lbl_ver.grid()
        else:
            self.lbl_ver.grid_remove()
        if c.paired:
            self.lbl_pair.configure(text=f"Paired with {c.s.server}" + (f" as {c.s.device_name}" if c.s.device_name else ""))
            self.pair_frame.grid_remove()
            self.lbl_hint.grid_remove()
        else:
            self.lbl_pair.configure(text="Not paired yet")
            self.pair_frame.grid()
            self.lbl_hint.grid()
        import time

        seen = c.adapter.last_seen
        if seen and time.monotonic() - seen < 5:
            h = c.recorder.hello or {}
            self.lbl_sim.configure(text=f"Assetto Corsa: {h.get('trackName') or h.get('track', '')} · {h.get('carName') or h.get('car', '')}")
        else:
            self.lbl_sim.configure(text="Waiting for Assetto Corsa… (enable the Lapboard app in the game)")
        cur = c.recorder.cur
        if cur:
            vid = "video " + (c.capture.label if c.capture else ("off: " + c.cap_error if c.cap_error else "off"))
            self.lbl_rec.configure(text=f"{'❚❚ Paused' if c.recorder.paused else '● Recording'} · {len(cur.laps)} laps · {vid}")
        else:
            self.lbl_rec.configure(text=("Processing the last session…" if c.processing else ""))
        if c.last_lap:
            self.lbl_lap.configure(text=fmt_lap(c.last_lap.timeS) + ("" if c.last_lap.valid else " *"))
        items = c.queue.items()[::-1]
        have = set(self.tv.get_children())
        for m in items:
            st = m["status"]
            pr = m.get("progress")
            if st == "uploading" and pr:
                st = f"uploading {pr[0] * 100 // max(1, pr[1])}%"
            elif st == "done":
                st = "uploaded"
            elif m.get("error"):
                st = f"{st}: {m['error'][:40]}"
            meta = m.get("meta") or {}
            import datetime as _dt

            when = _dt.datetime.fromtimestamp(m.get("created", 0)).strftime("%b %d  %H:%M")
            vals = (when, f"{meta.get('track', '')} · {meta.get('car', '')}", st)
            if m["name"] in have:
                self.tv.item(m["name"], values=vals)
            else:
                self.tv.insert("", "end", iid=m["name"], values=vals)

    # -------------------------------------------------------------- tray
    def _start_tray(self):
        try:
            import pystray
            from PIL import Image, ImageDraw
        except Exception:
            return
        img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        d.rectangle((6, 6, 58, 58), outline=(233, 230, 223, 255), width=5)
        d.line((22, 48, 30, 16), fill=(59, 130, 246, 255), width=7)
        d.line((36, 48, 44, 16), fill=(233, 230, 223, 255), width=7)
        menu = pystray.Menu(pystray.MenuItem("Show", lambda: self.ui_q.put(("show", None)) or self.root.after(0, self.show), default=True),
                            pystray.MenuItem("Quit", lambda: self.root.after(0, self.quit)))
        try:
            self.tray = pystray.Icon("lapboard-sim", img, "Lapboard Sim", menu)
            threading.Thread(target=self.tray.run, daemon=True).start()
        except Exception:
            self.tray = None

    def show(self):
        self.root.deiconify()
        self.root.lift()

    def on_close(self):
        if self.tray:
            self.root.withdraw()
        else:
            self.quit()

    def quit(self):
        if self.comp.recorder.cur and not messagebox.askyesno("Lapboard Sim", "A session is being recorded. Quit anyway?"):
            return
        self.comp.stop()
        if self.tray:
            self.tray.stop()
        self.root.destroy()

    def run(self):
        self.root.mainloop()


def run_app(settings):
    App(settings).run()
