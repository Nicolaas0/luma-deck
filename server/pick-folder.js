// Windows folder picker for the New session form: the modern Explorer-style "Select folder" dialog,
// opened by a short PowerShell run on this machine (the deck only listens on localhost, so the
// dialog appears on the same desktop as the window that asked). Resolves the chosen path, or null.
import { execFile } from 'node:child_process';

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class LumaPick {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialog {}
  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(); void GetParent();
    void GetDisplayName(uint sigdn, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    void GetAttributes(); void Compare();
  }
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
    void SetOptions(uint fos); void GetOptions(out uint fos);
    void SetDefaultFolder(IShellItem si); void SetFolder(IShellItem si);
    void GetFolder(); void GetCurrentSelection(); void SetFileName(); void GetFileName();
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
    void SetFileNameLabel(); void GetResult(out IShellItem si);
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr bc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IShellItem si);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  public static string Pick(string start, string title, string ok) {
    var d = (IFileOpenDialog)new FileOpenDialog();
    d.SetOptions(0x20 | 0x40 | 0x800); // pick folders, file system only, path must exist
    d.SetTitle(title);
    d.SetOkButtonLabel(ok);
    if (!String.IsNullOrEmpty(start)) {
      try { IShellItem f; SHCreateItemFromParsingName(start, IntPtr.Zero, typeof(IShellItem).GUID, out f); d.SetFolder(f); } catch {}
    }
    if (d.Show(GetForegroundWindow()) != 0) return null;
    IShellItem r; d.GetResult(out r);
    string p; r.GetDisplayName(0x80058000, out p);
    return p;
  }
}
'@
$p = [LumaPick]::Pick($env:LUMA_PICK_START, $env:LUMA_PICK_TITLE, $env:LUMA_PICK_OK)
if ($p) { [Console]::Out.Write($p) }
`;

// A dialog title or button label: one short line, or the default.
const label = (s, fallback) => String(s || '').replace(/[\r\n\0]+/g, ' ').trim().slice(0, 100) || fallback;

let open = null;
// title and ok: the dialog's title and OK button label (the Folder reference button uses its own).
export function pickFolder(start, { title, ok } = {}) {
  if (process.platform !== 'win32') return Promise.reject(new Error('The folder picker only works on Windows.'));
  if (open) return open; // one dialog at a time; a second click waits for the same answer
  open = new Promise((resolve, reject) => {
    // -EncodedCommand (UTF-16LE base64) so the quotes in the script survive Windows argument parsing.
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
      { env: { ...process.env, LUMA_PICK_START: start || '', LUMA_PICK_TITLE: label(title, 'Folder for new sessions'), LUMA_PICK_OK: label(ok, 'Use this folder') }, windowsHide: true, timeout: 30 * 60 * 1000, encoding: 'utf8' },
      (err, stdout, stderr) => {
        open = null;
        if (err) return reject(new Error((stderr || err.message).trim().split('\n')[0]));
        resolve(stdout.trim() || null);
      });
  });
  return open;
}
