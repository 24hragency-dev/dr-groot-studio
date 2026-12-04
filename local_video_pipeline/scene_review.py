"""Sampled local face and framing checks. This does not establish identity or ownership."""
import sys, os, json
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(__file__)), 'work', 'tracking-packages'))
import cv2

def inspect(file):
    cap=cv2.VideoCapture(file)
    if not cap.isOpened(): raise RuntimeError('Cannot open video for scene checks')
    fps=cap.get(cv2.CAP_PROP_FPS) or 30
    duration=cap.get(cv2.CAP_PROP_FRAME_COUNT)/fps
    detector=cv2.CascadeClassifier(cv2.data.haarcascades+'haarcascade_frontalface_default.xml')
    profile=cv2.CascadeClassifier(cv2.data.haarcascades+'haarcascade_profileface.xml')
    faces=[]
    count=max(5,min(30,int(duration/4)+1))
    for fraction in [(i+.5)/count for i in range(count)]:
        cap.set(cv2.CAP_PROP_POS_MSEC,duration*fraction*1000)
        ok,frame=cap.read()
        if not ok: continue
        height,width=frame.shape[:2]
        scale=min(1,720/width)
        image=cv2.resize(frame,(round(width*scale),round(height*scale)))
        gray=cv2.equalizeHist(cv2.cvtColor(image,cv2.COLOR_BGR2GRAY))
        boxes=list(detector.detectMultiScale(gray,1.12,5,minSize=(28,28)))
        for mirrored in [False,True]:
            view=cv2.flip(gray,1) if mirrored else gray
            for x,y,w,h in profile.detectMultiScale(view,1.12,5,minSize=(28,28)):
                boxes.append((image.shape[1]-x-w if mirrored else x,y,w,h))
        for x,y,w,h in boxes:
            faces.append(dict(x=float(x/image.shape[1]),y=float(y/image.shape[0]),w=float(w/image.shape[1]),h=float(h/image.shape[0]),at=round(duration*fraction,2)))
    cap.release()
    return dict(faces=faces,sampledFrames=count,width=width,height=height,note='Sampled frontal and mirrored-profile detection. Occlusions and unsampled moments can still be missed; review the full video.')

if __name__=='__main__':
    try:
        result=inspect(sys.argv[1])
        with open(sys.argv[2],'w',encoding='utf-8') as f: json.dump(result,f)
        print(json.dumps(dict(faces=len(result['faces']))))
    except Exception as e:
        print(str(e),file=sys.stderr);sys.exit(1)
