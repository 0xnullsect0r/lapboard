-- Test only (docs/spec/sim.md, "Testing"): CSP autopilot drives the player car, so the Lapboard
-- app and companion can be tested end to end without a driver. Autopilot invalidates laps.
local t, on = 0, false
function script.update(dt)
  t = t + dt
  if not on and t > 4 then
    physics.setCarAutopilot(true, false)
    on = true
  end
end
function script.windowMain(dt)
  ui.text(on and "Autopilot on" or "Autopilot in a moment")
end
