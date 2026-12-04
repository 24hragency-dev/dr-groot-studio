using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;

internal static class StudioSetup {
    const string PayloadHash = "PAYLOAD_HASH";
    const string Marker = ".dr-groot-setup-version";
    static byte[] Payload() {
        using (var s=Assembly.GetExecutingAssembly().GetManifestResourceStream("StudioPayload.zip"))
        using (var m=new MemoryStream()) { s.CopyTo(m); var b=m.ToArray();
            using(var hash=SHA256.Create()) if(BitConverter.ToString(hash.ComputeHash(b)).Replace("-","").ToLowerInvariant()!=PayloadHash) throw new Exception("The embedded app failed its integrity check. Download the setup again.");
            return b;
        }
    }
    static string SafePath(string folder,string relative) {
        if (String.IsNullOrWhiteSpace(relative) || relative.Contains(":") || relative.StartsWith("/") || relative.StartsWith("\\")) throw new Exception("Unsafe package path.");
        string root=Path.GetFullPath(folder).TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar;
        string target=Path.GetFullPath(Path.Combine(root,relative.Replace('/',Path.DirectorySeparatorChar)));
        if(!target.StartsWith(root,StringComparison.OrdinalIgnoreCase)) throw new Exception("Package path escapes the installation folder.");
        return target;
    }
    static void Extract(string folder) {
        folder=Path.GetFullPath(folder);
        var bytes=Payload();
        if(Directory.Exists(folder) && Directory.GetFileSystemEntries(folder).Length>0) {
            string marker=Path.Combine(folder,Marker);
            if(!File.Exists(marker) || File.ReadAllText(marker).Trim()!=PayloadHash)
                throw new Exception("This folder already contains files or a different app version. Choose an empty folder. To resume an existing copy, run Setup Studio.cmd in that copy; its downloads and settings are preserved.");
            if(!File.Exists(Path.Combine(folder,"Setup Studio.ps1"))) throw new Exception("The existing app is incomplete. Choose an empty folder to extract a clean copy.");
            return; // Same package: resume setup without overwriting account data, models or edits.
        }
        using(var archive=new ZipArchive(new MemoryStream(bytes),ZipArchiveMode.Read)) {
            foreach(var entry in archive.Entries) {
                if(!entry.FullName.StartsWith("DR-Groot-Studio/",StringComparison.Ordinal)) throw new Exception("Unexpected package root.");
                string relative=entry.FullName.Substring("DR-Groot-Studio/".Length);
                if(relative.Length>0) SafePath(folder,relative);
            }
            Directory.CreateDirectory(folder);
            foreach(var entry in archive.Entries) {
                string relative=entry.FullName.Substring("DR-Groot-Studio/".Length);
                if(relative.Length==0) continue;
                string target=SafePath(folder,relative);
                if(entry.FullName.EndsWith("/")) {Directory.CreateDirectory(target); continue;}
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                using(var source=entry.Open()) using(var dest=new FileStream(target,FileMode.CreateNew,FileAccess.Write)) source.CopyTo(dest);
            }
        }
        File.WriteAllText(Path.Combine(folder,Marker),PayloadHash);
    }
    static void Shortcut(string path,string target,string folder) {
        object shell=null,link=null;
        try {
            var type=Type.GetTypeFromProgID("WScript.Shell"); shell=Activator.CreateInstance(type);
            link=type.InvokeMember("CreateShortcut",BindingFlags.InvokeMethod,null,shell,new object[]{path});
            link.GetType().InvokeMember("TargetPath",BindingFlags.SetProperty,null,link,new object[]{target});
            link.GetType().InvokeMember("WorkingDirectory",BindingFlags.SetProperty,null,link,new object[]{folder});
            link.GetType().InvokeMember("Save",BindingFlags.InvokeMethod,null,link,null);
        } finally {
            if(link!=null)System.Runtime.InteropServices.Marshal.FinalReleaseComObject(link);
            if(shell!=null)System.Runtime.InteropServices.Marshal.FinalReleaseComObject(shell);
        }
    }
    static void Shortcuts(string folder) {
        string group=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),"DR Groot Studio");Directory.CreateDirectory(group);
        foreach(string item in new[]{"Start Studio","Setup Studio","Stop Studio"}) Shortcut(Path.Combine(group,item+".lnk"),Path.Combine(folder,item+".cmd"),folder);
        Shortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"DR Groot Studio.lnk"),Path.Combine(folder,"Start Studio.cmd"),folder);
        Shortcut(Path.Combine(group,"Usage guide.lnk"),Path.Combine(folder,"HOW TO USE.pdf"),folder);
    }
    [STAThread] static int Main(string[] args) {
        // Offline packaging tests only: never run downloads, account setup, or create shortcuts.
        if(args.Length==2 && args[0]=="--extract-only") {try {Extract(args[1]);return 0;}catch(Exception e){File.WriteAllText(Path.Combine(Path.GetTempPath(),"DR-Groot-setup-test-error.txt"),e.Message);return 1;}}
        Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
        var form=new Form{Text="DR Groot Studio Setup",ClientSize=new Size(650,390),StartPosition=FormStartPosition.CenterScreen,FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,Font=new Font("Segoe UI",10)};
        form.Controls.Add(new Label{Text="Install DR Groot Studio",Font=new Font("Segoe UI",21,FontStyle.Bold),Location=new Point(25,20),AutoSize=true});
        form.Controls.Add(new Label{Text="One setup for the dashboard, Telegram worker and local video tools.\nFirst checks your CPU, RAM, graphics and free space.\nReview the download plan, then install missing components.\nLeave Dub Studio open when it appears; do not click Download selected.",Location=new Point(27,78),Size=new Size(595,100)});
        form.Controls.Add(new Label{Text="Install into an empty folder:",Location=new Point(27,193),AutoSize=true});
        var folder=new TextBox{Text=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"DR Groot Studio"),Location=new Point(27,220),Size=new Size(490,28)};
        var browse=new Button{Text="Browse...",Location=new Point(530,218),Size=new Size(92,31)};
        browse.Click+=(s,e)=>{using(var d=new FolderBrowserDialog()){d.Description="Choose an empty folder for Studio";if(d.ShowDialog()==DialogResult.OK)folder.Text=d.SelectedPath;}};
        var status=new Label{Text="Free local setup. Internet is required for component downloads.",Location=new Point(27,265),Size=new Size(595,42)};
        var install=new Button{Text="Check PC and set up",Location=new Point(409,325),Size=new Size(212,40)};
        install.Click+=(s,e)=>{
            install.Enabled=false;browse.Enabled=false;folder.Enabled=false;form.UseWaitCursor=true;
            try {
                string dest=Path.GetFullPath(folder.Text.Trim());status.Text="Checking and extracting the app...";Application.DoEvents();Extract(dest);
                try{Shortcuts(dest);}catch{MessageBox.Show("Studio was extracted, but a shortcut could not be created. Use Start Studio.cmd in the installation folder.","Shortcuts");}
                var psi=new ProcessStartInfo("powershell.exe","-NoProfile -NoExit -ExecutionPolicy Bypass -File \""+Path.Combine(dest,"Setup Studio.ps1")+"\" -Install"){UseShellExecute=true,WorkingDirectory=dest};
                Process.Start(psi); MessageBox.Show("Setup continues in the terminal window. Keep it and Dub Studio open. The terminal shows downloads and any account details needed.\n\nIf setup stops, run Setup Studio.cmd in the installation folder to resume.","Setup started");form.Close();
            } catch(Exception error){MessageBox.Show(error.Message,"Setup needs attention",MessageBoxButtons.OK,MessageBoxIcon.Warning);install.Enabled=true;browse.Enabled=true;folder.Enabled=true;}
            finally{form.UseWaitCursor=false;}
        };
        form.Controls.AddRange(new Control[]{folder,browse,status,install});Application.Run(form);return 0;
    }
}
