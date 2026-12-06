"""Demo-GIF fuer guthaben-agent aus einem echten Lauf (run.txt): HTML-Zustaende -> Headless-Chrome -> ffmpeg."""
import os, subprocess, sys, html, glob

D = os.path.dirname(os.path.abspath(__file__))
CHROME = glob.glob(os.path.join(os.environ["LOCALAPPDATA"], "ms-playwright/chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe"))[0]
W, H = 960, 560

CMD = 'agent "The slug tests fail. Fix slugify in slug.js so all tests pass, then run npm test." --ordner ./todo-app --modell haiku --budget 0.3'
HEAD = ["Agent: claude-haiku-5-5 in C:\\Projekte\\todo-app, Budget 0.3 $, max. 15 Runden",
        "Auftrag (1 Zeile, 115 Zeichen): The slug tests fail. Fix slugify in slug.js so all tests pass, then run npm tes…"]
TOOLS = ["Glob **/{slug,*slug*}*.{js,test.js,spec.js}", "Bash cat package.json", "Read slug.js", "Read slug.test.js", "Edit slug.js", "Bash npm test"]
RESULT = ["Fixed `slugify` in `slug.js`: it now lowercases, strips punctuation, and replaces all whitespace runs with hyphens (the old code only replaced the first space).",
          "`npm test` passes all 3 tests (simple, several words, punctuation), 0 failures.",
          "I changed only the one line in `slug.js`; nothing was committed."]
COST = "Ergebnis: ok | Kosten: 0.0023 $ | Tokens: 62336 (ein 1217, aus 1264, Cache lesen 51858, schreiben 7997)"

CSS = """*{box-sizing:border-box;margin:0;padding:0}
body{width:%dpx;height:%dpx;background:linear-gradient(135deg,#0c4a6e,#0f172a 55%%,#1e1b4b);font-family:'Cascadia Code',Consolas,monospace;display:flex;align-items:center;justify-content:center}
.win{width:900px;height:510px;background:#0b0f19;border-radius:14px;box-shadow:0 30px 60px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.08);overflow:hidden;display:flex;flex-direction:column}
.bar{height:34px;background:#161b26;display:flex;align-items:center;padding:0 14px;gap:8px;color:#8b93a7;font-size:13px}
.dot{width:12px;height:12px;border-radius:50%%}
.body{flex:1;padding:16px 20px;color:#d6dae3;font-size:13.5px;line-height:1.55;overflow:hidden;white-space:pre-wrap;word-break:break-word}
.p{color:#34d399}.c{color:#e8eaf0}.h{color:#8b93a7}.t{color:#7dd3fc}.r{color:#e8eaf0;margin-top:10px}.k{color:#fbbf24;margin-top:10px}
code{color:#f0abfc}.cur{display:inline-block;width:8px;height:15px;background:#34d399;vertical-align:-3px}
""" % (W, H)

def esc(s):
    s = html.escape(s)
    parts = s.split("`")
    return "".join(f"<code>{p}</code>" if i % 2 else p for i, p in enumerate(parts))

def page(n_cmd, stage, n_tools=0, n_res=0, cursor=True):
    out = [f'<div><span class="p">$ </span><span class="c">{html.escape(CMD[:n_cmd])}</span>' + ('<span class="cur"></span>' if cursor and stage == 0 else "") + "</div>"]
    if stage >= 1:
        out += [f'<div class="h">{html.escape(l)}</div>' for l in HEAD]
        out += [f'<div class="t">  &gt; {html.escape(l)}</div>' for l in TOOLS[:n_tools]]
    if stage >= 2:
        out.append('<div class="r">' + "<br>".join(esc(l) for l in RESULT[:n_res]) + "</div>")
    if stage >= 3:
        out.append(f'<div class="k">{html.escape(COST)}</div>')
    return f"""<!doctype html><html><head><meta charset="utf-8"><style>{CSS}</style></head><body><div class="win">
<div class="bar"><span class="dot" style="background:#ff5f57"></span><span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span><span style="margin-left:10px">Git Bash &mdash; guthaben-agent (real run)</span></div>
<div class="body">{''.join(out)}</div></div></body></html>"""

states = [(page(0, 0), 0.7)]
for i in range(1, 17):
    states.append((page(round(len(CMD) * i / 16), 0), 0.07))
states.append((page(len(CMD), 0, cursor=False), 0.6))
states.append((page(len(CMD), 1, 0), 0.8))
for n in range(1, len(TOOLS) + 1):
    states.append((page(len(CMD), 1, n), 0.55))
for n in range(1, 4):
    states.append((page(len(CMD), 2, len(TOOLS), n), 0.9))
states.append((page(len(CMD), 3, len(TOOLS), 3), 4.5))

fr = os.path.join(D, "frames"); os.makedirs(fr, exist_ok=True)
lst = []
for i, (h, dur) in enumerate(states):
    hp = os.path.join(fr, f"s{i:02d}.html"); pp = os.path.join(fr, f"s{i:02d}.png")
    open(hp, "w", encoding="utf-8").write(h)
    subprocess.run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", f"--window-size={W},{H}", f"--screenshot={pp}", "file:///" + hp.replace("\\", "/")], check=True, capture_output=True)
    lst.append(f"file '{pp.replace(chr(92), '/')}'\nduration {dur}")
lst.append(f"file '{pp.replace(chr(92), '/')}'")
open(os.path.join(fr, "list.txt"), "w").write("\n".join(lst) + "\n")
out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(D, "demo.gif")
pal = os.path.join(fr, "pal.png")
base = ["ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", os.path.join(fr, "list.txt")]
subprocess.run(base + ["-vf", "fps=12,scale=800:-1:flags=lanczos,palettegen=stats_mode=diff", pal], check=True)
subprocess.run(base + ["-i", pal, "-lavfi", "fps=12,scale=800:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4", out], check=True)
print(out, os.path.getsize(out) // 1024, "KB")
