import base64, gzip, sys, json

b64 = open(sys.argv[1]).read().strip()
raw = base64.b64decode(b64)
html = gzip.decompress(raw).decode('utf-8')
open(sys.argv[2], 'w').write(html)
print("decompressed length:", len(html))
