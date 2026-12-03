import http from 'node:http'
// Deterministic browser QA only. Production never imports this server.
http.createServer(async(req,res)=>{
 res.setHeader('Access-Control-Allow-Origin','http://127.0.0.1:5177')
 res.setHeader('Access-Control-Allow-Headers','Content-Type')
 if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}
 let body='';for await(const chunk of req)body+=chunk
 const input=JSON.parse(body)
 res.setHeader('Content-Type','application/json')
 if((input.documentText||'').includes('[fail]')){res.writeHead(503);res.end(JSON.stringify({error:'Test service unavailable. Retry analysis.'}));return}
 if(!input.documentText&&!input.fileBase64){res.writeHead(400);res.end(JSON.stringify({error:'Requirements missing'}));return}
 console.log('Verified analysis input:',input.fileName?'file':'prompt')
 res.end(JSON.stringify({reply:'Your project plan is ready for review.',summary:'Accessibility project plan',interactionId:'fixture',tasks:[{id:'fixture-1',title:'Audit accessible campus routes',owner:'You',due:'2026-12-08',priority:'High',effort:'2h'},{id:'fixture-2',title:'Build accessible route prototype',owner:'Amelia',due:'2026-12-09',priority:'Medium',effort:'4h'}]}))
}).listen(5180,'127.0.0.1',()=>console.log('QA fixture on 5180'))
