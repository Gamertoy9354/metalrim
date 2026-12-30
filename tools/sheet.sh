#!/bin/bash
# tools/sheet.sh <name> "<query>" "a:js;;b:js" : screenshots on one contact sheet shots/<name>.jpg
cd "$(dirname "$0")/.." && rm -f shots/_$1-*.png; timeout 100 node tools/shot.mjs --url "/?skip&dev&$2" --out shots/_$1.png --size ${4:-1280x720} --timeout 40000 --settle ${5:-700} --shots "$3" 2>&1 | grep -v "wrote" | cut -c1-700 | head -20
python -I - "$1" <<'PY'
import sys,glob
from PIL import Image
f=sorted(glob.glob(f'shots/_{sys.argv[1]}-*.png')); w,h=(853,480) if len(f)>1 else (1280,720)
o=Image.new('RGB',(w*min(2,len(f)),h*((len(f)+1)//2)))
for i,p in enumerate(f): o.paste(Image.open(p).convert('RGB').resize((w,h)),((i%2)*w,(i//2)*h))
o.save(f'shots/{sys.argv[1]}.jpg',quality=88)
PY
