#!/usr/bin/env python3
# 幼小衔接乐园的本地服务器：和 python -m http.server 一样，但每次都让浏览器重新检查文件，
# 这样改了题目或代码，刷新一下就能看到，不会一直显示旧的缓存。
# 用法：python3 serve.py [端口]   默认 8801
import os, sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

class NoCache(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache, must-revalidate')
        super().end_headers()
    def log_message(self, fmt, *args):
        sys.stderr.write('%s - %s\n' % (self.address_string(), fmt % args))

if __name__ == '__main__':
    root = os.path.dirname(os.path.abspath(__file__)); os.chdir(root)
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8801
    ThreadingHTTPServer(('0.0.0.0', port), NoCache).serve_forever()
