import sys,httpx,json
sys.path.insert(0,'.')
from app.jarvis import gemini_voice as g
for m in g.MODELS:
    r=httpx.post(f"{g.BASE}/{m}:generateContent",headers={"x-goog-api-key":g._key()},json={"contents":[{"parts":[{"text":"Hello there, good evening."}]}],"generationConfig":{"responseModalities":["AUDIO"]}},timeout=40)
    print(m,r.status_code)
    if r.status_code!=200:
        for d in r.json()['error'].get('details',[]):
            for v in d.get('violations',[]): print('  ',v.get('quotaId'),v.get('quotaValue'))
            if 'retryDelay' in d: print('   retry',d['retryDelay'])
