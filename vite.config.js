import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// PDF.js requests individual CMaps by their original filename, on demand.
const resolve = createRequire(import.meta.url).resolve;
const folder = join(dirname(resolve('pdfjs-dist/package.json')), 'cmaps');
const names = new Set(readdirSync(folder).filter(name => name.endsWith('.bcmap') || name === 'LICENSE'));

export default {
  // A linked pdfjs-dist can place the worker outside Vite's project root.
  server: { fs: { allow: [process.cwd(), resolve('pdfjs-dist/build/pdf.worker.mjs')] } },
  plugins: [{
    name: 'pdfjs-cmaps',
    configureServer(server){
      server.middlewares.use('/cmaps', (req, res, next) => {
        const name = req.url.slice(1).split('?')[0];
        if(!names.has(name)) return next();
        res.setHeader('Content-Type', 'application/octet-stream');
        res.end(readFileSync(join(folder, name)));
      });
    },
    generateBundle(){
      for(const name of names){
        this.emitFile({type:'asset', fileName:'cmaps/'+name, source:readFileSync(join(folder, name))});
      }
    }
  }]
};
