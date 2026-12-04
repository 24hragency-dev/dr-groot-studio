"""Locate the selected visual mark only while it is present in the matched scene."""
import sys,json
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'work'/'tracking-packages'))
import cv2,numpy as np
video,reference,options=sys.argv[1:4];o=json.loads(options);im=cv2.imread(reference);h,w=im.shape[:2];tb=o['target_box'];x,y,r,b=[int(tb[i]/1000*(w if i%2==0 else h)) for i in range(4)];template=cv2.cvtColor(im[max(0,y):min(h,b),max(0,x):min(w,r)],cv2.COLOR_BGR2GRAY)
if template.size<64:raise RuntimeError('The selected logo is too small to match')
cap=cv2.VideoCapture(video);fps=cap.get(cv2.CAP_PROP_FPS) or 30;start=max(0,float(o['start']));end=min(float(o['end']),start+120);cap.set(cv2.CAP_PROP_POS_MSEC,start*1000);points=[];box=o['box'];index=0;last=start-1/fps
while True:
    ok,frame=cap.read()
    if not ok:break
    t=float(cap.get(cv2.CAP_PROP_POS_MSEC))/1000
    if t<start-.1 or (index and t<=last):t=start+index/fps
    last=t
    if t>end:break
    index+=1;fh,fw=frame.shape[:2];small=cv2.resize(frame,(540,max(2,round(fh*540/fw))));sh,sw=small.shape[:2];gray=cv2.cvtColor(small,cv2.COLOR_BGR2GRAY)
    left=max(0,int((box['x']-.12)*sw));top=max(0,int((box['y']-.1)*sh));right=min(sw,int((box['x']+box['w']+.12)*sw));bottom=min(sh,int((box['y']+box['h']+.1)*sh));roi=gray[top:bottom,left:right];best=(-1,None)
    for scale in [.86,.93,1,1.07,1.14]:
        tw=max(8,round(box['w']*sw*scale));th=max(8,round(box['h']*sh*scale))
        if tw>=roi.shape[1] or th>=roi.shape[0]:continue
        resized=cv2.resize(template,(tw,th));score=cv2.matchTemplate(roi,resized,cv2.TM_CCOEFF_NORMED);_,value,_,pos=cv2.minMaxLoc(score)
        if value>best[0]:best=(value,(left+pos[0],top+pos[1],tw,th))
    value,found=best;point={'at':round(t,5),'present':value>=.62,'score':round(float(value),4)}
    if found:point.update(dict(zip(['x','y','w','h'],[found[0]/sw,found[1]/sh,found[2]/sw,found[3]/sh])))
    points.append(point)
cap.release();present=[p for p in points if p['present']]
if len(present)<2:raise RuntimeError('The selected logo could not be located confidently in this scene. Specify its time or send a clearer video frame.')
print(json.dumps({'points':points,'step':1/fps,'detectedFrames':len(present),'checkedFrames':len(points),'firstVisible':present[0]['at'],'lastVisible':present[-1]['at'],'note':'Replacement is limited to frames where the selected logo is matched. Review transition frames and low-confidence matches.'}))
