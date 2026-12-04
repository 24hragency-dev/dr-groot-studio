"""Inspect frame coverage, placement and subtitle-band contrast using local OpenCV."""
import sys,json,time
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'work'/'tracking-packages'))
import cv2,numpy as np
file,output,options_json=sys.argv[1:4];options=json.loads(options_json);cap=cv2.VideoCapture(file);total=int(cap.get(cv2.CAP_PROP_FRAME_COUNT));fps=cap.get(cv2.CAP_PROP_FPS) or 30
detector=cv2.CascadeClassifier(cv2.data.haarcascades+'haarcascade_frontalface_default.xml');start=time.monotonic();checked=0;collisions=[];contrast=[];boxes=options.get('boxes',[])
while True:
    ok,frame=cap.read()
    if not ok:break
    image=cv2.resize(frame,(180,320));gray=cv2.cvtColor(image,cv2.COLOR_BGR2GRAY)
    faces=detector.detectMultiScale(gray,1.15,4,minSize=(16,16))
    for x,y,w,h in faces:
        f={'x':x/180,'y':y/320,'w':w/180,'h':h/320}
        for b in boxes:
            if not b.get('start',0)<=checked/fps<=b.get('end',86400):continue
            area=max(0,min(f['x']+f['w'],b['x']+b['w'])-max(f['x'],b['x']))*max(0,min(f['y']+f['h'],b['y']+b['h'])-max(f['y'],b['y']))
            if area>.0003 and len(collisions)<100:collisions.append({'at':round(checked/fps,2),'element':b.get('label','overlay'),'face':f})
    if checked%max(1,int(fps))==0:
        band=gray[230:300];luminance=float(np.mean(band))/255;contrast.append({'at':round(checked/fps,2),'whiteContrast':round(1.05/(luminance+.05),2),'busy':float(np.std(band))>55})
    checked+=1
    if time.monotonic()-start>45:break
cap.release();report={'checkedFrames':checked,'totalFrames':total,'coverage':round(checked/max(1,total),4),'continuous':checked>=total,'collisions':collisions,'subtitleContrastWarnings':[c for c in contrast if c['whiteContrast']<3 or c['busy']],'note':'Every decoded frame in the reported coverage was checked. Frontal-face detection can miss profiles; contrast estimates use the caption background band and require visual review.'}
Path(output).write_text(json.dumps(report),encoding='utf-8');print(json.dumps({'coverage':report['coverage'],'collisions':len(collisions)}))
