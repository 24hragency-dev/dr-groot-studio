"""Local bounded region tracking. Input/output are JSON files owned by the video job."""
import json, sys, os, math
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(__file__)), 'work', 'tracking-packages'))
import cv2

def track(config):
    cap = cv2.VideoCapture(config['input'])
    if not cap.isOpened():
        raise RuntimeError('The local tracker cannot open this video')
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    duration = cap.get(cv2.CAP_PROP_FRAME_COUNT) / fps
    start = max(0, float(config.get('start', 0)))
    end = min(duration, float(config.get('end', duration)))
    cap.set(cv2.CAP_PROP_POS_MSEC, start * 1000)
    ok, frame = cap.read()
    if not ok:
        raise RuntimeError('Cannot read the selected starting frame')
    original_h, original_w = frame.shape[:2]
    width = min(720, original_w)
    scale = width / original_w
    height = round(original_h * scale)
    frame = cv2.resize(frame, (width, height))
    box = config.get('box')
    if not box:
        cascade = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
        faces = cascade.detectMultiScale(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), 1.12, 5, minSize=(30, 30))
        if len(faces) == 0:
            raise RuntimeError('No confident frontal face found. Circle the subject in a frame first.')
        x, y, w, h = max(faces, key=lambda b: b[2] * b[3])
        box = dict(x=x/width, y=y/height, w=w/width, h=h/height)
    rect = tuple(int(box[k] * (width if k in ('x', 'w') else height)) for k in ('x', 'y', 'w', 'h'))
    if rect[2] < 5 or rect[3] < 5:
        raise RuntimeError('Selected tracking region is too small')
    factory = getattr(cv2, 'TrackerCSRT_create', None)
    if factory is None:
        factory = cv2.legacy.TrackerCSRT_create
    tracker = factory()
    tracker.init(frame, rect)
    points = [dict(t=start, **box)]
    lost = []
    interval = max(1, int(fps / 8))
    frame_index = int(start * fps)
    while frame_index / fps < end:
        ok, frame = cap.read()
        if not ok:
            break
        frame_index += 1
        if frame_index % interval:
            continue
        frame = cv2.resize(frame, (width, height))
        found, rect = tracker.update(frame)
        t = frame_index / fps
        if not found:
            lost.append(round(t, 3))
            if len(lost) >= 5:
                break
            continue
        x, y, w, h = rect
        point = dict(t=round(t, 3), x=max(0, x/width), y=max(0, y/height), w=min(1, w/width), h=min(1, h/height))
        if points and t - points[-1]['t'] < .25:
            continue
        points.append(point)
    cap.release()
    if len(points) < 2:
        raise RuntimeError('Tracking did not hold the selection. Use a shorter time range or a clearer region.')
    return dict(points=points, start=start, end=points[-1]['t'], requestedEnd=end, lost=lost, requiresReview=bool(lost), width=original_w, height=original_h)

if __name__ == '__main__':
    try:
        with open(sys.argv[1], encoding='utf-8') as f:
            config = json.load(f)
        result = track(config)
        with open(sys.argv[2], 'w', encoding='utf-8') as f:
            json.dump(result, f, indent=2)
        print(json.dumps({'points': len(result['points']), 'lost': len(result['lost']), 'end': result['end']}))
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
