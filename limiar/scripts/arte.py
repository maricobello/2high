# Gera os retratos e altares no Pollinations (grátis), corta a marca d'água e salva em art/*.webp.
# Uso: python3 scripts/arte.py jobs.json [--force]
import json, sys, time, urllib.parse, urllib.request, io, os
from PIL import Image
jobs = json.load(open(sys.argv[1]))
force = "--force" in sys.argv
out = os.path.join(os.path.dirname(__file__), "..", "art")
os.makedirs(out, exist_ok=True)
for j in jobs:
    dest = os.path.join(out, j["id"] + ".webp")
    if os.path.exists(dest) and not force:
        continue
    w, h = (576, 768) if j["kind"] == "card" else (1024, 576)
    url = "https://image.pollinations.ai/prompt/" + urllib.parse.quote(j["prompt"]) + f"?width={w}&height={h}&seed=11&nologo=true&model=flux"
    for attempt in range(5):
        try:
            data = urllib.request.urlopen(url, timeout=180).read()
            img = Image.open(io.BytesIO(data)).convert("RGB")
            W, H = img.size
            # corta bordas e a faixa de baixo onde fica a marca d'água
            img = img.crop((int(W * .05), int(H * .04), int(W * .95), int(H * .88)))
            img = img.resize((360, 420) if j["kind"] == "card" else (640, 300), Image.LANCZOS)
            img.save(dest, "WEBP", quality=74, method=6)
            print("ok", j["id"], os.path.getsize(dest) // 1024, "KB", flush=True)
            break
        except Exception as e:
            print("erro", j["id"], attempt, e, flush=True)
            time.sleep(8 * (attempt + 1))
    time.sleep(2)
print("fim", flush=True)
