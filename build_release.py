from pathlib import Path
import hashlib,json
ROOT=Path(__file__).resolve().parent
VERSION='5.9.5'
s=(ROOT/'src/index.template.html').read_text()
css=(ROOT/'css/app.css').read_text()
s=s.replace('<link href="./css/app.css" rel="stylesheet"/>','<style id="release-css">\n'+css+'\n</style>')
for name in ['v5','app']:
 old='<script defer="" src="./js/'+name+'.js"></script>'
 assert old in s
 s=s.replace(old,'')
js='\n'.join('<script id="release-'+n+'">\n'+(ROOT/f'js/{n}.js').read_text()+'\n</script>' for n in ['v5','app','cloud','sync','activity'])
# Embed the initial content in the hashed app shell: no extra fetch or mixed-version seed.
seed=json.loads((ROOT/'data/demo.json').read_text())
seed_text=json.dumps(seed,ensure_ascii=False,separators=(',',':')).replace('<',r'\u003c')
s=s.replace('</body>','<script type="application/json" id="initial-demo-data">'+seed_text+'</script>\n'+js+'\n</body>')
assert '<style id="release-css">' in s and 'release-app' in s and 'release-v5' in s and 'src="./js/' not in s
s=s.replace('<meta charset="utf-8"/>','<meta charset="utf-8"/><meta name="todaywhat-build" content="'+VERSION+'"/>')
(ROOT/'index.html').write_text(s)
(ROOT/'release.json').write_text(json.dumps({'version':VERSION,'indexSha256':hashlib.sha256(s.encode()).hexdigest()},separators=(',',':'))+'\n')

# Only this directory is deployed as public static assets.
import shutil
public=ROOT/'public'
public.mkdir(exist_ok=True)
for name in ['index.html','release.json','sw.js','manifest.webmanifest','_headers']:
 shutil.copy2(ROOT/name,public/name)
for name in ['css','js','data','icons']:
 shutil.copytree(ROOT/name,public/name,dirs_exist_ok=True)
