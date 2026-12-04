"""Refine screenshot coordinates using the known video aspect and visible circular avatar."""
import sys,json
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'work'/'tracking-packages'))
import cv2,numpy as np
im=cv2.imread(sys.argv[1]);o=json.loads(sys.argv[2])
if im is None:raise RuntimeError('Screenshot could not be decoded')
h,w=im.shape[:2];vb=list(o['video_box']);tb=list(o['target_box']);notes=[]
expected_height=w/float(o.get('aspect',.5625));pad=int((h-expected_height)/2)
if w/h<.8 and pad>h*.025:
    bands=np.concatenate([im[:pad].reshape(-1,3),im[h-pad:].reshape(-1,3)]).astype(np.int16)
    red=(bands[:,2]>50)&(bands[:,2]>bands[:,1]*1.5)&(bands[:,2]>bands[:,0]*1.5)
    pixels=bands[~red]
    if len(pixels) and np.mean(pixels.max(axis=1)<16)>.9:
        vb=[0,pad/h*1000,1000,(h-pad)/h*1000];notes.append('Centered phone letterbox verified against known video aspect, ignoring red drawing strokes.')
rows=np.count_nonzero(np.any(im>8,axis=2),axis=1);content=np.where(rows>w*.7)[0]
if not notes and w/h<.8 and len(content):
    top,bottom=int(content.min()),int(content.max())+1;aspect=w/(bottom-top)
    if top>h*.02 and bottom<h*.98 and abs(aspect-float(o.get('aspect',.5625)))/float(o.get('aspect',.5625))<.06:
        vb=[0,top/h*1000,1000,bottom/h*1000];notes.append('Phone letterbox bars excluded using the actual video aspect.')
shape='rect'
if o.get('refineText'):
    x,y,r,b=[int(tb[i]/1000*(w if i%2==0 else h)) for i in range(4)]
    x,y,r,b=max(0,x-4),max(0,y-16),min(w,r+4),min(h,b+16)
    roi=im[y:b,x:r]
    if roi.size:
        # Neutral bright glyphs only; exclude red drawing strokes and dark scenery.
        pixels=roi.astype(np.int16)
        mask=((pixels.min(axis=2)>95)&((pixels.max(axis=2)-pixels.min(axis=2))<65)).astype(np.uint8)*255
        count,labels,stats,centres=cv2.connectedComponentsWithStats(mask)
        glyphs=[i for i in range(1,count) if stats[i,4]>=3 and stats[i,3]>=3 and stats[i,3]<min(25,max(12,(b-y)*.5)) and stats[i,2]<max(25,(r-x)*.2)]
        if len(glyphs)>=3:
            best=max(glyphs,key=lambda i:sum(1 for j in glyphs if abs(centres[j,1]-centres[i,1])<max(4,stats[i,3]*.5)))
            line=[i for i in glyphs if abs(centres[i,1]-centres[best,1])<max(4,stats[best,3]*.5)]
            lx=min(stats[i,0] for i in line);ly=min(stats[i,1] for i in line)
            rr=max(stats[i,0]+stats[i,2] for i in line);bb=max(stats[i,1]+stats[i,3] for i in line)
            if rr-lx<(r-x)*.4:
                # Some pale letters merge into pale scenery. Keep the model's horizontal
                # extent in that case, while using the detected text baseline vertically.
                lx=min(lx,max(0,int(tb[0]/1000*w)-x));rr=max(rr,min(r-x,int(tb[2]/1000*w)-x))
            if len(line)>=3 and (rr-lx)*(bb-ly)<roi.shape[0]*roi.shape[1]*.7:
                tb=[max(x,x+lx-3)/w*1000,max(y,y+ly-3)/h*1000,min(r,x+rr+3)/w*1000,min(b,y+bb+3)/h*1000]
                notes.append('Bright text glyphs refined locally; the drawn red circle and surrounding scenery are excluded.')
if o.get('refineCircle'):
    x,y,r,b=[int(tb[i]/1000*(w if i%2==0 else h)) for i in range(4)];pad=8;x=max(0,x-pad);y=max(0,y-pad);r=min(w,r+pad);b=min(h,b+pad);roi=im[y:b,x:r];side=min(r-x,b-y)
    if side>25:
        circles=cv2.HoughCircles(cv2.cvtColor(roi,cv2.COLOR_BGR2GRAY),cv2.HOUGH_GRADIENT,1,side/2,param1=90,param2=24,minRadius=int(side*.29),maxRadius=int(side*.48))
        if circles is not None:
            candidates=[c for c in circles[0] if c[0]-c[2]>=-2 and c[1]-c[2]>=-2 and c[0]+c[2]<=r-x+2 and c[1]+c[2]<=b-y+2]
            if candidates:
                cx,cy,rad=min(candidates,key=lambda c:abs(c[0]-(r-x)/2)+abs(c[1]-(b-y)/2)+abs(c[2]-side*.41));rad+=2
                tb=[max(0,(x+cx-rad)/w*1000),max(0,(y+cy-rad)/h*1000),min(1000,(x+cx+rad)/w*1000),min(1000,(y+cy+rad)/h*1000)];shape='ellipse';notes.append('Circular avatar boundary refined locally; the drawn red circle is excluded.')
vx,vy,vr,vbott=vb;tx,ty,tr,tbottom=tb
tx,ty,tr,tbottom=max(vx,tx),max(vy,ty),min(vr,tr),min(vbott,tbottom)
tb=[tx,ty,tr,tbottom]
if tr<=tx or tbottom<=ty:raise RuntimeError('The selected object is outside the actual video frame. Mark an object inside the video.')
box={'x':(tx-vx)/(vr-vx),'y':(ty-vy)/(vbott-vy),'w':(tr-tx)/(vr-vx),'h':(tbottom-ty)/(vbott-vy),'shape':shape}
pixels=im.astype(np.int16);red=((pixels[:,:,2]>70)&(pixels[:,:,2]>pixels[:,:,1]*1.7)&(pixels[:,:,2]>pixels[:,:,0]*1.7)).astype(np.uint8)*255
contours,_=cv2.findContours(cv2.morphologyEx(red,cv2.MORPH_CLOSE,np.ones((7,7),np.uint8)),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)
marks=[]
for contour in contours:
    rx,ry,rw,rh=cv2.boundingRect(contour)
    if rw>w*.1 and rh>h*.025 and rw*rh<w*h*.5 and .015<cv2.countNonZero(red[ry:ry+rh,rx:rx+rw])/(rw*rh)<.7:marks.append([rx/w*1000,ry/h*1000,(rx+rw)/w*1000,(ry+rh)/h*1000])
print(json.dumps({'video_box':vb,'target_box':tb,'box':box,'notes':notes,'markBoxes':marks},default=lambda x:float(x)))
