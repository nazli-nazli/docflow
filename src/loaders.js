let pdfjsPromise;
let mammothPromise;
let jszipPromise;

export function loadPdfjs(){
  if(!pdfjsPromise){
    pdfjsPromise = import('pdfjs-dist/build/pdf.mjs').then(pdfjsLib=>{
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.mjs',
        import.meta.url
      ).toString();
      return pdfjsLib;
    });
  }
  return pdfjsPromise;
}

export function loadMammoth(){
  if(!mammothPromise) mammothPromise = import('mammoth').then(module=>module.default || module);
  return mammothPromise;
}

export function loadJSZip(){
  if(!jszipPromise) jszipPromise = import('jszip').then(module=>module.default || module);
  return jszipPromise;
}
