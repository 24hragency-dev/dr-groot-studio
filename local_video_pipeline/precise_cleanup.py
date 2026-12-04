"""Small, explicitly selected overlay cleanup using installed local OpenCV."""
import sys,json,time,bisect,os
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'work'/'tracking-packages'))
import cv2,numpy as np
source,output,options=sys.argv[1:4];regions=json.loads(Path(options[1:]).read_text(encoding='utf-8') if options.startswith('@') else options)
for r in regions:
    if not 0<r['w']*r['h']<=.04:raise ValueError('Select the small logo itself, not the surrounding scene')
    r['_times']=[p['at'] for p in r.get('tracking',{}).get('points',[])]
    r['_replacement']=cv2.imread(r['replacementFile'],cv2.IMREAD_UNCHANGED) if r.get('replacementFile') else None
cap=cv2.VideoCapture(source);fps=cap.get(cv2.CAP_PROP_FPS) or 30;w=int(cap.get(3));h=int(cap.get(4));writer=cv2.VideoWriter(output,cv2.VideoWriter_fourcc(*'mp4v'),fps,(w,h))
if not writer.isOpened():raise RuntimeError('Local cleanup encoder could not start')
reference=cv2.VideoCapture(source)
for r in regions:
    points=r.get('tracking',{}).get('points',[]);visible=[p['at'] for p in points if p.get('present')];candidates=[p for p in points if not p.get('present') and p.get('score',1)<.3 and p['at']>=0]
    centre=(min(visible)+max(visible))/2 if visible else 0;r['_cleanFrames']=[]
    for p in sorted(candidates,key=lambda p:abs(p['at']-centre))[:4]:
        reference.set(cv2.CAP_PROP_POS_MSEC,p['at']*1000);ok,clean=reference.read()
        if ok and clean.shape[:2]==(h,w):r['_cleanFrames'].append(clean)
reference.release()
count=changed=0;start=time.monotonic();restored={'temporal':0,'flat_neighbour':0,'estimated':0}
try:
    while True:
        ok,frame=cap.read()
        if not ok:break
        mask=np.zeros((h,w),np.uint8);active=[]
        for r in regions:
            if r.get('start',0)<=count/fps<=r.get('end',86400):
                box=r
                if r['_times']:
                    at=count/fps;i=bisect.bisect_left(r['_times'],at);choices=[n for n in [i-1,i] if 0<=n<len(r['_times'])];n=min(choices,key=lambda n:abs(r['_times'][n]-at));point=r['tracking']['points'][n]
                    if not point.get('present') or abs(point['at']-at)>r['tracking'].get('step',1/fps)*.8:continue
                    box=point
                x=max(1,int(box['x']*w));y=max(1,int(box['y']*h));rw=min(w-x-1,max(2,int(box['w']*w)));rh=min(h-y-1,max(2,int(box['h']*h)))
                if r.get('shape')=='ellipse':cv2.ellipse(mask,(x+rw//2,y+rh//2),(rw//2,rh//2),0,0,360,255,-1)
                else:cv2.rectangle(mask,(x,y),(x+rw,y+rh),255,-1)
                active.append((r,x,y,rw,rh))
        if np.any(mask):
            original=frame.copy()
            frame=cv2.inpaint(frame,mask,3,cv2.INPAINT_TELEA);changed+=1
            for r,x,y,rw,rh in active:
                mode='estimated';margin=6;left=max(0,x-margin);top=max(0,y-margin);right=min(w,x+rw+margin);bottom=min(h,y+rh+margin)
                border=np.ones((bottom-top,right-left),bool);border[y-top:y-top+rh,x-left:x-left+rw]=False
                for clean in r['_cleanFrames']:
                    delta=np.abs(original[top:bottom,left:right].astype(float)-clean[top:bottom,left:right].astype(float))
                    if np.any(border) and float(delta[border].mean())<4:
                        localmask=mask[y:y+rh,x:x+rw]>0;patch=frame[y:y+rh,x:x+rw];patch[localmask]=clean[y:y+rh,x:x+rw][localmask];mode='temporal';break
                asset=r['_replacement']
                # A circular badge on a flat button needs a clean neighbouring fill,
                # rather than spreading the badge's coloured rim into the hole.
                if mode!='temporal':
                    strip=original[y+rh//5:y+rh*4//5,x+rw+3:min(w,x+rw+max(9,rw//7))].reshape(-1,3) if r.get('shape')=='ellipse' and x+rw+4<w else original[top:bottom,left:right][border]
                    if len(strip)>12:
                        # Ignore white lettering and black outlines beside the badge.
                        saturated=strip[np.ptp(strip.astype(float),axis=1)>35]
                        pixels=saturated if len(saturated)>len(strip)*.5 else strip
                        colour=np.median(pixels,axis=0);uniform=np.mean(np.max(np.abs(pixels.astype(float)-colour),axis=1)<14)
                        if uniform>.8:
                            localmask=mask[y:y+rh,x:x+rw]>0;patch=frame[y:y+rh,x:x+rw];patch[localmask]=colour.astype(np.uint8);mode='flat_neighbour'
                restored[mode]+=1
                replacement_text=r.get('replacementText')
                if replacement_text:
                    try:
                        from PIL import Image,ImageDraw,ImageFont
                        font_file=Path(os.environ.get('WINDIR','C:/Windows'))/'Fonts'/'arialbi.ttf'
                        if not font_file.exists():raise ImportError('Local Arial font unavailable')
                        cache=r.setdefault('_textMasks',{});key=(rw,rh)
                        if key not in cache:
                            size=max(7,rh);font=ImageFont.truetype(str(font_file),size)
                            while size>=7:
                                font=ImageFont.truetype(str(font_file),size);bounds=font.getbbox(replacement_text,stroke_width=1)
                                if bounds[2]-bounds[0]<=rw-4 and bounds[3]-bounds[1]<=rh-2:break
                                size-=1
                            if size<7:raise RuntimeError('The new text is too long for this small region. Shorten it or choose a larger text area.')
                            ink=Image.new('RGBA',(rw,rh));draw=ImageDraw.Draw(ink)
                            draw.text(((rw-(bounds[2]-bounds[0]))/2-bounds[0],(rh-(bounds[3]-bounds[1]))/2-bounds[1]),replacement_text,font=font,fill=(245,245,245,255),stroke_width=1,stroke_fill=(15,15,15,230))
                            cache[key]=np.array(ink)
                        ink=cache[key];alpha=ink[:,:,3:4]/255;patch=frame[y:y+rh,x:x+rw];patch[:]=(ink[:,:,:3][:,:,::-1]*alpha+patch*(1-alpha)).astype(np.uint8)
                    except ImportError:
                        if not replacement_text.isascii():raise RuntimeError('This text needs the optional local Pillow font renderer.')
                        font=cv2.FONT_HERSHEY_DUPLEX|cv2.FONT_ITALIC;size,baseline=cv2.getTextSize(replacement_text,font,1,1)
                        scale=max(.05,min((rw-4)/max(1,size[0]),(rh-3)/max(1,size[1]+baseline)));size,baseline=cv2.getTextSize(replacement_text,font,scale,1)
                        patch=frame[y:y+rh,x:x+rw];origin=(max(1,(rw-size[0])//2),max(size[1],(rh+size[1]-baseline)//2))
                        cv2.putText(patch,replacement_text,origin,font,scale,(15,15,15),2,cv2.LINE_AA);cv2.putText(patch,replacement_text,origin,font,scale,(245,245,245),1,cv2.LINE_AA)
                if asset is None:continue
                ah,aw=asset.shape[:2];scale=min(rw/aw,rh/ah);tw=max(1,round(aw*scale));th=max(1,round(ah*scale));logo=cv2.resize(asset,(tw,th));lx=x+(rw-tw)//2;ly=y+(rh-th)//2;alpha=(logo[:,:,3:4]/255*.95) if logo.shape[2]==4 else np.ones((th,tw,1));frame[ly:ly+th,lx:lx+tw]=(logo[:,:,:3]*alpha+frame[ly:ly+th,lx:lx+tw]*(1-alpha)).astype(np.uint8)
        writer.write(frame);count+=1
        if time.monotonic()-start>180:raise RuntimeError('Cleanup exceeded its time budget. Use a shorter selected scene.')
finally:cap.release();writer.release()
if not count or not changed:raise RuntimeError('The selected region/time did not affect any frames')
print(json.dumps({'frames':count,'affectedFrames':changed,'restoration':restored,'backgroundReviewRequired':restored['estimated']>0,'method':'Clean neighbouring frames or matching flat background first; local inpainting only in a review sample when uncertain.','note':'Pixels outside the selected mask are not processed. Hidden background cannot be guaranteed exact without a clean source; uncertain reconstruction requires your sample review.'}))
