import sys, os, glob
from PIL import Image, ImageDraw
src, out, per = sys.argv[1], sys.argv[2], int(sys.argv[3])
files = sorted(f for f in os.listdir(src) if f.endswith('.png'))
os.makedirs(out, exist_ok=True)
W = 240
for i in range(0, len(files), per):
    chunk = files[i:i+per]
    ims = []
    for f in chunk:
        im = Image.open(os.path.join(src, f)).convert('RGB')
        im = im.resize((W, int(im.height * W / im.width)))
        ims.append((f, im))
    H = max(im.height for _, im in ims) + 22
    sheet = Image.new('RGB', (W * len(ims) + 6 * len(ims), H), 'white')
    d = ImageDraw.Draw(sheet)
    for j, (f, im) in enumerate(ims):
        x = j * (W + 6)
        d.text((x + 2, 4), f[:-4], fill='black')
        sheet.paste(im, (x, 22))
        d.rectangle([x, 22, x + W - 1, 22 + im.height - 1], outline='#888')
    sheet.save(os.path.join(out, f'sheet_{i//per:02d}.png'))
print(len(files), 'frames ->', (len(files)+per-1)//per, 'sheets')
