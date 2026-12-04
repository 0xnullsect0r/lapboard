#!/usr/bin/env python3
"""Synthetic "Demo Circuit": a made-up closed course on open desert near El Mirage, CA. No real
traces. Writes demo.route.json (planned route with corners) and demo.track.json (finish + 2
splits) for the app's Demo drive and the store screenshots:

  python3 apps/android/store/tools/demo_circuit.py apps/android/app/src/main/assets/demo
"""
import json, math, sys
out = sys.argv[1]
LAT0, LON0 = 34.6295, -117.6150  # El Mirage dry lake (open flat ground)
M = 111_320.0
# a hand-drawn closed circuit (metres), smoothed by Chaikin corner cutting, resampled every 4 m
ctl=[(0,0),(700,0),(820,70),(800,250),(620,300),(500,210),(380,250),(300,430),(120,440),(30,340),(160,200),(-80,110)]
for _ in range(5):
    nxt=[]
    for i in range(len(ctl)):
        p,q=ctl[i],ctl[(i+1)%len(ctl)]
        nxt+= [(0.75*p[0]+0.25*q[0],0.75*p[1]+0.25*q[1]),(0.25*p[0]+0.75*q[0],0.25*p[1]+0.75*q[1])]
    ctl=nxt
dense=[]
for i in range(len(ctl)):
    p,q=ctl[i],ctl[(i+1)%len(ctl)]
    for k in range(10): dense.append((p[0]+(q[0]-p[0])*k/10,p[1]+(q[1]-p[1])*k/10))
dense.append(dense[0])
pts=[dense[0]]; acc=0.0
for i in range(1,len(dense)):
    acc+=math.dist(dense[i],dense[i-1])
    if acc>=4.0: pts.append(dense[i]); acc=0.0
pts.append(dense[0])
x,y=pts[-1]
ex,ey=pts[-1]; N=len(pts)-1
pts=[(px-ex*i/N, py-ey*i/N) for i,(px,py) in enumerate(pts)]
pts[-1]=pts[0]
def ll(p): return (round(LAT0+p[1]/M,7), round(LON0+p[0]/(M*math.cos(math.radians(LAT0))),7))
geo=[ll(p) for p in pts]
cum=[0.0]
for i in range(1,len(pts)): cum.append(cum[-1]+math.dist(pts[i],pts[i-1]))
length=cum[-1]
hd=[math.degrees(math.atan2(pts[i+1][0]-pts[i][0], pts[i+1][1]-pts[i][1]))%360 for i in range(len(pts)-1)]
turn=[0.0]+[((hd[i]-hd[i-1]+540)%360)-180 for i in range(1,len(hd))]
corners=[]; i=0
while i<len(turn):
    if abs(turn[i])>0.5:
        j=i; sgn=1 if turn[i]>0 else -1; ang=0
        while j<len(turn) and abs(turn[j])>0.5 and (turn[j]>0)==(sgn>0): ang+=turn[j]; j+=1
        a=abs(ang)
        if a>=10:
            grade=1 if a>=140 else 2 if a>=95 else 3 if a>=65 else 4 if a>=40 else 5 if a>=20 else 6
            mid=(i+j)//2
            corners.append({"n":len(corners)+1,"distM":round(cum[mid],1),"startM":round(cum[i],1),"endM":round(cum[min(j,len(cum)-1)],1),
                            "dir":"R" if sgn>0 else "L","grade":grade,"apex":list(geo[mid])})
        i=j
    else: i+=1
route={"points":[list(g) for g in geo],"roadNames":[[0,"Demo Circuit"]],"sideRoads":[],"corners":corners,"source":"demo","updatedAt":0}
json.dump(route,open(f"{out}/demo.route.json","w"))
def at(d): return min(range(len(cum)),key=lambda k:abs(cum[k]-d))
def tp(d,r=25):
    k=at(d); la,lo=geo[k]; return {"lat":la,"lon":lo,"radius":r,"heading":round(hd[min(k,len(hd)-1)])}
track={"name":"Demo Circuit","definition":{"mode":"circuit","start":None,"finish":tp(40),"splits":[tp(length*0.36),tp(length*0.68)],"version":1}}
json.dump(track,open(f"{out}/demo.track.json","w"))
print("length",round(length),"points",len(geo),"corners",len(corners),[(c["dir"],c["grade"]) for c in corners])
