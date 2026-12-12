const fs=require("fs"),path=require("path"),acorn=require("acorn"),walk=require("acorn-walk");
const s=fs.readFileSync(path.join(__dirname,"..","src","bilibili.deobf.js"),"utf8");
const lines=s.split("\n");
const lineOf=(off)=>s.slice(0,off).split("\n").length;
const ast=acorn.parse(s,{ecmaVersion:"latest",sourceType:"script",allowReturnOutsideFunction:true,allowAwaitOutsideFunction:true,ranges:true});
// top-level block
let block=null;
for(const st of ast.body){ if(st.type==="BlockStatement"){ block=st; break; } }
console.log("top-level statements:",ast.body.map(x=>x.type).join(","));
console.log("block body count:",block.body.length);
block.body.forEach((st,i)=>{
  const ln=lineOf(st.start);
  // find first interesting token text
  let txt=s.slice(st.start,Math.min(st.end,st.start+120)).replace(/\s+/g," ");
  console.log(i, st.type, "line",ln, JSON.stringify(txt.slice(0,110)));
});
// async IIFE: find CallExpression in block whose callee is async arrow/function
walk.full(block,(n)=>{
  if(n.type==="CallExpression"&&n.callee&&(n.callee.type==="ArrowFunctionExpression"||n.callee.type==="FunctionExpression")&&n.callee.async){
    console.log("\n=== async IIFE at line",lineOf(n.start),"range",n.start,n.end,"body statements:",n.callee.body.body.length);
    n.callee.body.body.forEach((st,i)=>{
      const ln=lineOf(st.start);
      let txt=s.slice(st.start,Math.min(st.end,st.start+130)).replace(/\s+/g," ");
      console.log(i,st.type,"L"+ln,JSON.stringify(txt.slice(0,120)));
    });
  }
});
