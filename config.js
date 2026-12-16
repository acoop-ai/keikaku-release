// 公開用の設定（窓口のアドレスと、ログインの戻り先）。鍵・ID は置かない（ログインの Client ID は窓口の bootstrap から受け取る）。
// 窓口（GAS）のアドレスは、コピー台②で PO が貼る（ここには書かない）。
window.APP_CONFIG = Object.freeze({ gasUrl: 'https://script.google.com/macros/s/AKfycbwQaNtIReCa_p4HCOtUuRf3d7XYWdlkKnDv7-8yxgEcUcvHeyml_OEN-YQYXEAChVQ/exec', oauthRedirectUri: 'https://acoop-ai.github.io/keikaku-release/', clientId: '', dev: false });
