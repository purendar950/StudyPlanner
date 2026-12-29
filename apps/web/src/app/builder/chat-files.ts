export type StudyFile = {label:string; image?:string; text?:string};
export async function readStudyFile(file:File):Promise<StudyFile>{
  if(!file.size || file.size>5*1024*1024) throw Error("Choose a non-empty file up to 5 MB.");
  const canvas=document.createElement("canvas");
  const ctx=canvas.getContext("2d");
  if(!ctx) throw Error("File preview unavailable.");
  if(file.type==="application/pdf"){
    const pdf=await import("pdfjs-dist");
    pdf.GlobalWorkerOptions.workerSrc=new URL("pdfjs-dist/build/pdf.worker.min.mjs",import.meta.url).toString();
    const loading=pdf.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false});
    try {
      const doc=await loading.promise;
      let text="";
      let pages=0;
      for(let i=1;i<=Math.min(doc.numPages,10) && text.length<12000;i++){
        const page=await doc.getPage(i);
        const parts=await page.getTextContent();
        const line=parts.items.map(t=>"str" in t?t.str:"").join(" ").trim();
        if(line) text+="\nPage "+i+"\n"+line;
        pages=i;
      }
      if(text) return {label:"PDF · text from first "+pages+" of "+doc.numPages+" pages · "+Math.min(text.length,12000)+" characters",text:text.slice(0,12000)};
      const page=await doc.getPage(1);
      const {width,height}=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:1600/Math.max(width,height)});
      canvas.width=viewport.width;canvas.height=viewport.height;
      await page.render({canvas,viewport}).promise;
      return {label:"Scanned PDF · first page only",image:canvas.toDataURL("image/jpeg",.86)};
    } finally {await loading.destroy();}
  }
  if(!["image/png","image/jpeg","image/webp"].includes(file.type)) throw Error("Choose a JPG, PNG, WebP or PDF.");
  const bitmap=await createImageBitmap(file);
  try{
    const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    ctx.fillStyle="white";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    return {label:"Image · "+canvas.width+" × "+canvas.height,image:canvas.toDataURL("image/jpeg",.86)};
  } finally {bitmap.close();}
}
