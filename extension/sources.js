// GNOME 42 loader. The same JSON registry is imported by Node and the preview.
const { Gio } = imports.gi;
const ByteArray = imports.byteArray;
const Me = imports.misc.extensionUtils.getCurrentExtension();
const [ok, bytes] = Gio.File.new_for_path(
  `${Me.path}/sources.json`).load_contents(null);
if (!ok) throw new Error('Cannot load HUD source registry.');
var Sources = JSON.parse(ByteArray.toString(bytes));
