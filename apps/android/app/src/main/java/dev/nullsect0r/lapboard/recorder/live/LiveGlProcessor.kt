package dev.nullsect0r.lapboard.recorder.live

import android.graphics.SurfaceTexture
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.EGLSurface
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.opengl.Matrix
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.Surface
import androidx.camera.core.SurfaceOutput
import androidx.camera.core.SurfaceProcessor
import androidx.camera.core.SurfaceRequest
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.concurrent.Executor

/**
 * The live stream's camera tap (docs/spec/live.md): a CameraX [SurfaceProcessor] for the Preview
 * use case. Every camera frame lands in one OES texture and is drawn (a) to the Preview's output
 * surface while a screen shows it, and (b) to the live encoder's input surface, centre-cropped to
 * its size, rotated upright for landscape and thinned to its frame rate. Everything runs on one GL
 * thread; the local VideoCapture recording is not involved.
 */
internal class LiveGlProcessor : SurfaceProcessor {
    private val thread = HandlerThread("lapboard-live-gl").apply { start() }
    private val h = Handler(thread.looper)
    val executor = Executor { r -> h.post(r) }

    /** False while no screen shows the preview (its output is then a drain nobody looks at). */
    @Volatile var renderPreview = true
    /** Degrees to rotate the camera image so it's upright in the encoded stream (0 or 180 in landscape). */
    @Volatile var rotationDegrees = 0
    /** Frames seen from the camera (stats). */
    @Volatile var frames = 0L
        private set

    private var display: EGLDisplay = EGL14.EGL_NO_DISPLAY
    private var context: EGLContext = EGL14.EGL_NO_CONTEXT
    private var config: EGLConfig? = null
    private var pbuffer: EGLSurface = EGL14.EGL_NO_SURFACE
    private var program = 0
    private var aPos = 0; private var aTex = 0; private var uTex = 0

    private var tex = 0
    private var input: SurfaceTexture? = null
    private var inW = 0; private var inH = 0
    private val texMatrix = FloatArray(16)
    private val drawMatrix = FloatArray(16)

    private class Out(val output: SurfaceOutput, val egl: EGLSurface, val w: Int, val h: Int)
    private val outputs = ArrayList<Out>()

    private class Enc(val surface: Surface, val egl: EGLSurface, val w: Int, val h: Int, val fps: Int) { var lastTs = 0L }
    private var enc: Enc? = null
    private var released = false

    private val quad: FloatBuffer = floats(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f)
    private val quadTex: FloatBuffer = floats(0f, 0f, 1f, 0f, 0f, 1f, 1f, 1f)

    // ---------------------------------------------------------------- CameraX side (GL thread)

    override fun onInputSurface(request: SurfaceRequest) {
        if (released) { request.willNotProvideSurface(); return }
        try {
            ensureEgl()
            val old = input
            val texId = IntArray(1).also { GLES20.glGenTextures(1, it, 0) }[0]
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, texId)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
            val st = SurfaceTexture(texId)
            st.setDefaultBufferSize(request.resolution.width, request.resolution.height)
            inW = request.resolution.width; inH = request.resolution.height
            val surface = Surface(st)
            tex = texId
            input = st
            st.setOnFrameAvailableListener({ onFrame(it) }, h)
            request.provideSurface(surface, executor) {
                st.setOnFrameAvailableListener(null)
                st.release(); surface.release()
                GLES20.glDeleteTextures(1, intArrayOf(texId), 0)
                if (input === st) input = null
            }
            if (old != null && old !== st) old.setOnFrameAvailableListener(null)
            Log.i(TAG, "camera input ${inW}x$inH")
        } catch (t: Throwable) {
            Log.e(TAG, "input surface", t)
            request.willNotProvideSurface()
        }
    }

    override fun onOutputSurface(output: SurfaceOutput) {
        if (released) { output.close(); return }
        try {
            ensureEgl()
            val surface = output.getSurface(executor) { ev ->
                if (ev.eventCode == SurfaceOutput.Event.EVENT_REQUEST_CLOSE) {
                    outputs.firstOrNull { it.output === output }?.let { o ->
                        EGL14.eglDestroySurface(display, o.egl); outputs.remove(o)
                    }
                    output.close()
                }
            }
            val egl = EGL14.eglCreateWindowSurface(display, config, surface, intArrayOf(EGL14.EGL_NONE), 0)
            outputs += Out(output, egl, output.size.width, output.size.height)
        } catch (t: Throwable) {
            Log.e(TAG, "output surface", t)
            output.close()
        }
    }

    // ---------------------------------------------------------------- the encoder (any thread)

    /** Draw frames into [surface] (the encoder's input) at [w]×[h], at most [fps] a second; null stops. */
    fun setEncoder(surface: Surface?, width: Int, height: Int, fps: Int, done: (() -> Unit)? = null) { h.post {
        enc?.let { EGL14.eglDestroySurface(display, it.egl) }
        enc = null
        if (surface != null && !released) runCatching {
            ensureEgl()
            enc = Enc(surface, EGL14.eglCreateWindowSurface(display, config, surface, intArrayOf(EGL14.EGL_NONE), 0), width, height, fps)
        }.onFailure { Log.e(TAG, "encoder surface", it) }
        done?.invoke()
    } }

    fun release() { h.post {
        released = true
        enc?.let { EGL14.eglDestroySurface(display, it.egl) }; enc = null
        outputs.forEach { EGL14.eglDestroySurface(display, it.egl); it.output.close() }; outputs.clear()
        input?.setOnFrameAvailableListener(null)
        if (display != EGL14.EGL_NO_DISPLAY) {
            EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
            if (pbuffer != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, pbuffer)
            EGL14.eglDestroyContext(display, context)
            EGL14.eglTerminate(display)
        }
        display = EGL14.EGL_NO_DISPLAY
        thread.quitSafely()
    } }

    // ---------------------------------------------------------------- per frame (GL thread)

    private fun onFrame(st: SurfaceTexture) {
        if (released || st !== input) return
        try {
            EGL14.eglMakeCurrent(display, pbuffer, pbuffer, context)
            st.updateTexImage()
            st.getTransformMatrix(texMatrix)
            val ts = st.timestamp
            frames++
            if (renderPreview) for (o in outputs) {
                o.output.updateTransformMatrix(drawMatrix, texMatrix)
                draw(o.egl, o.w, o.h, drawMatrix)
                EGL14.eglSwapBuffers(display, o.egl)
            }
            val e = enc
            if (e != null && (e.lastTs == 0L || ts - e.lastTs >= 1_000_000_000L / e.fps * 85 / 100)) {
                e.lastTs = ts
                encoderMatrix(e.w, e.h)
                draw(e.egl, e.w, e.h, drawMatrix)
                EGLExt.eglPresentationTimeANDROID(display, e.egl, ts)
                EGL14.eglSwapBuffers(display, e.egl)
            }
        } catch (t: Throwable) {
            Log.w(TAG, "frame", t)
        }
    }

    /** Texture matrix for the encoder: centre crop to its aspect, then the upright rotation. */
    private fun encoderMatrix(w: Int, h: Int) {
        var sx = 1f; var sy = 1f
        if (inW > 0 && inH > 0) {
            val inA = inW.toFloat() / inH; val outA = w.toFloat() / h
            if (inA > outA) sx = outA / inA else sy = inA / outA
        }
        val flip = if (rotationDegrees == 180) -1f else 1f
        val c = FloatArray(16)
        Matrix.setIdentityM(c, 0)
        Matrix.translateM(c, 0, 0.5f, 0.5f, 0f)
        Matrix.scaleM(c, 0, sx * flip, sy * flip, 1f)
        Matrix.translateM(c, 0, -0.5f, -0.5f, 0f)
        Matrix.multiplyMM(drawMatrix, 0, texMatrix, 0, c, 0)
    }

    private fun draw(target: EGLSurface, w: Int, h: Int, m: FloatArray) {
        EGL14.eglMakeCurrent(display, target, target, context)
        GLES20.glViewport(0, 0, w, h)
        GLES20.glUseProgram(program)
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, tex)
        GLES20.glUniformMatrix4fv(uTex, 1, false, m, 0)
        GLES20.glEnableVertexAttribArray(aPos)
        GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 0, quad)
        GLES20.glEnableVertexAttribArray(aTex)
        GLES20.glVertexAttribPointer(aTex, 2, GLES20.GL_FLOAT, false, 0, quadTex)
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
    }

    // ---------------------------------------------------------------- EGL setup

    private fun ensureEgl() {
        if (display != EGL14.EGL_NO_DISPLAY) return
        display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
        val v = IntArray(2)
        check(EGL14.eglInitialize(display, v, 0, v, 1)) { "eglInitialize" }
        val attrs = intArrayOf(
            EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
            EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
            EGL14.EGL_SURFACE_TYPE, EGL14.EGL_WINDOW_BIT or EGL14.EGL_PBUFFER_BIT,
            EGL_RECORDABLE_ANDROID, 1,
            EGL14.EGL_NONE,
        )
        val cfgs = arrayOfNulls<EGLConfig>(1)
        val n = IntArray(1)
        check(EGL14.eglChooseConfig(display, attrs, 0, cfgs, 0, 1, n, 0) && n[0] > 0) { "no EGL config" }
        config = cfgs[0]
        context = EGL14.eglCreateContext(display, config, EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
        check(context != EGL14.EGL_NO_CONTEXT) { "eglCreateContext" }
        pbuffer = EGL14.eglCreatePbufferSurface(display, config, intArrayOf(EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE), 0)
        EGL14.eglMakeCurrent(display, pbuffer, pbuffer, context)
        program = link(VERTEX, FRAGMENT)
        aPos = GLES20.glGetAttribLocation(program, "aPos")
        aTex = GLES20.glGetAttribLocation(program, "aTex")
        uTex = GLES20.glGetUniformLocation(program, "uTex")
    }

    private fun link(vs: String, fs: String): Int {
        fun shader(type: Int, src: String) = GLES20.glCreateShader(type).also {
            GLES20.glShaderSource(it, src); GLES20.glCompileShader(it)
            val ok = IntArray(1); GLES20.glGetShaderiv(it, GLES20.GL_COMPILE_STATUS, ok, 0)
            check(ok[0] != 0) { "shader: ${GLES20.glGetShaderInfoLog(it)}" }
        }
        val p = GLES20.glCreateProgram()
        GLES20.glAttachShader(p, shader(GLES20.GL_VERTEX_SHADER, vs))
        GLES20.glAttachShader(p, shader(GLES20.GL_FRAGMENT_SHADER, fs))
        GLES20.glLinkProgram(p)
        return p
    }

    companion object {
        private const val TAG = "LapboardLiveGl"
        private const val EGL_RECORDABLE_ANDROID = 0x3142
        private const val VERTEX = """
            attribute vec4 aPos;
            attribute vec4 aTex;
            uniform mat4 uTex;
            varying vec2 vTex;
            void main() { gl_Position = aPos; vTex = (uTex * aTex).xy; }
        """
        private const val FRAGMENT = """
            #extension GL_OES_EGL_image_external : require
            precision mediump float;
            uniform samplerExternalOES sTex;
            varying vec2 vTex;
            void main() { gl_FragColor = texture2D(sTex, vTex); }
        """

        private fun floats(vararg v: Float): FloatBuffer =
            ByteBuffer.allocateDirect(v.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply { put(v); position(0) }
    }
}
