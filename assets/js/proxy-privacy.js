(function(){
    function sync(){
      var root=document.getElementById("root");if(!root)return;
      var mode=Array.from(root.querySelectorAll("select")).find(function(s){return Array.from(s.options).some(function(o){return o.value==="proxy"})&&Array.from(s.options).some(function(o){return o.value==="direct"})});
      var key=root.querySelector('input[type="password"]');
      if(key){var label=key.closest("label");if(label)label.hidden=!!(mode&&mode.value==="proxy")}
    }
    var root=document.getElementById("root");if(!root)return;
    root.addEventListener("change",sync,true);new MutationObserver(sync).observe(root,{childList:true,subtree:true});sync();
  })();
