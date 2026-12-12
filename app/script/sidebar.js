window.addEventListener('DOMContentLoaded', () => {

  let webview = document.getElementById('sidebar');
  webview.addEventListener("dom-ready", function () {
    alert('DOMContentLoaded');
    console.log('DOMContentLoaded');
    webview.openDevTools({mode: 'detach'});
    window.addEventListener('message', function (event) {
      // 确保消息是从 inject.js 发送过来的
      console.warn('received message:');
      console.warn(JSON.stringify(event.data));
    })
  })
})

