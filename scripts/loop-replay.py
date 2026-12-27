#!/usr/bin/env python3
"""A synthetic circuit replay for RecorderDebugActivity: a 500 m-radius loop with a finish line and
two splits in the header, five laps at slightly different speeds. Writes loop.csv here.

  python3 scripts/loop-replay.py
  adb push loop.csv /data/local/tmp/ && adb shell run-as dev.nullsect0r.lapboard sh -c 'mkdir -p files/replay && cp /data/local/tmp/loop.csv files/replay/'
  adb shell am start -n dev.nullsect0r.lapboard/.recorder.RecorderDebugActivity \
    --es replay loop.csv --ef speed 10 --es mode circuit --ez track_from_replay true --ez video false
"""
import math
lat0,lon0,R=45.595,-122.693,500.0
mlat=111320.0; mlon=111320.0*math.cos(math.radians(lat0))
def pos(a): return lat0+R*math.sin(a)/mlat, lon0-R*math.cos(a)/mlon  # a=0 at west point
out=["# End Point: %.7f,%.7f"%pos(0.0),"# Split Point 1: %.7f,%.7f"%pos(2*math.pi/3),"# Split Point 2: %.7f,%.7f"%pos(4*math.pi/3),
     "Time,GPS_Update,Latitude,Longitude,Speed (KPH),Heading,Accuracy (m)"]
t=0.0; a=-0.3; dt=0.2
for i in range(10): 
    la,lo=pos(a); out.append("%.1f,1,%.7f,%.7f,0,0.0,4"%(t,la,lo)); t+=dt
speeds=[95,100,98,102,97]
for lap in range(5):
    v=speeds[lap]/3.6
    end=a+2*math.pi if lap<4 else a+2*math.pi+0.5
    while a<end:
        vv=v*(1+0.08*math.sin(3*a))
        a+=vv*dt/R; la,lo=pos(a)
        hdg=(90-math.degrees(a)+360)%360  # rough
        out.append("%.1f,1,%.7f,%.7f,%.1f,%.1f,4"%(t,la,lo,vv*3.6,hdg)); t+=dt
open("loop.csv","w").write("\n".join(out)+"\n")
print(len(out), t)
