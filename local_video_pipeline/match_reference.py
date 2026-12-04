import sys,json
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'work'/'tracking-packages'))
import cv2,numpy as np
video,reference,box_json=sys.argv[1:4]
box=json.loads(box_json);ref=cv2.imread(reference)
if ref is None:raise RuntimeError('Screenshot could not be opened')
h,w=ref.shape[:2];x,y,r,b=box;target_box=None
ref=ref[int(y*h/1000):int(b*h/1000),int(x*w/1000):int(r*w/1000)]
if ref.size==0:raise RuntimeError('The screenshot video region is invalid.')
def signature(frame):
    return cv2.resize(cv2.GaussianBlur(frame,(9,9),0),(96,96)).astype(np.float32)/255
target=signature(ref);colours=ref.astype(np.int16);redmark=((colours[:,:,2]>50)&(colours[:,:,2]>colours[:,:,1]*1.5)&(colours[:,:,2]>colours[:,:,0]*1.5)).astype(np.uint8)
redmark=cv2.dilate(redmark,np.ones((9,9),np.uint8));valid=cv2.resize(redmark,(96,96),interpolation=cv2.INTER_NEAREST)==0
if np.mean(valid)<.4:raise RuntimeError('The drawing covers too much of the screenshot. Use a thin circle around the object.')
cap=cv2.VideoCapture(video);fps=cap.get(cv2.CAP_PROP_FPS) or 30;duration=cap.get(cv2.CAP_PROP_FRAME_COUNT)/fps
anchor=float(sys.argv[4]) if len(sys.argv)>4 else None
if anchor is not None and not 0<=anchor<duration:raise RuntimeError('That timestamp is outside this video. Choose a time within its duration.')
search_start=max(0,anchor-2) if anchor is not None else 0;search_end=min(duration,anchor+2) if anchor is not None else duration
scores=[]
for t in np.arange(search_start,search_end,.25 if anchor is not None else .5):
    cap.set(cv2.CAP_PROP_POS_MSEC,float(t*1000));ok,frame=cap.read()
    if ok:scores.append((float(t),float(np.abs(signature(frame)-target)[valid].mean())))
cap.release()
if not scores:raise RuntimeError('Video frames could not be matched')
i=min(range(len(scores)),key=lambda i:scores[i][1]);best=scores[i];left=right=i
while left>0 and scores[left-1][1]<min(.18,best[1]+.05):left-=1
while right+1<len(scores) and scores[right+1][1]<min(.18,best[1]+.05):right+=1
print(json.dumps({'matched':best[1]<.16,'time':best[0],'start':max(0,scores[left][0]-.25),'end':min(duration,scores[right][0]+.75),'difference':best[1],'duration':duration,'targetBox':target_box}))
