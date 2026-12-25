/* Proves the #root boot card disappears when React actually mounts (the card is a
   plain child of #root, so createRoot().render() replaces it). Skipped when React is
   not installed locally — the repository ships no node_modules on purpose. */
const fs=require('fs'),path=require('path');
let JSDOM,React,ReactDOM;
try{
  ({JSDOM}=require('/tmp/jsd/pkg/package/lib/api.js'));
  React=require('/tmp/rt/node_modules/react');
  ReactDOM=require('/tmp/rt/node_modules/react-dom/client');
}catch(e){ console.log('boot card unmount: SKIPPED (react/jsdom not installed)'); process.exit(0); }
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const rootHtml=/<div id="root">([\s\S]*?)<\/div>\s*<\/div>\s*<script>/.exec(html);
const dom=new JSDOM('<div id="root">'+rootHtml[1]+'</div>');
const doc=dom.window.document;
globalThis.window=dom.window;globalThis.document=doc;globalThis.navigator=dom.window.navigator;
const root=ReactDOM.createRoot(doc.getElementById('root'));
root.render(React.createElement('main',null,'app'));
setTimeout(()=>{
  if(doc.getElementById('aop-boot')){ console.error('boot card survived mount'); process.exit(1); }
  console.log('boot card unmount on React mount: OK');
},120);
