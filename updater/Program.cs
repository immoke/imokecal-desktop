using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class Program
{
    private const string Product = "imokecal-desktop";
    private const int ArchiveLimit = 256 * 1024 * 1024;
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 128 * 1024 };
    private static readonly Regex Hash = new Regex(@"\A[0-9a-f]{64}\z");
    private static readonly Regex StageName = new Regex(@"\A\.imokecal-update-[A-Za-z0-9]{6}\z");
    private static readonly Regex VersionNumber = new Regex(@"\A(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){3}\z");

    public sealed class Request
    {
        public string currentVersion { get; set; }
        public string baseSha256 { get; set; }
        public string locale { get; set; }
    }

    public sealed class Manifest
    {
        public int schema { get; set; }
        public string product { get; set; }
        public string version { get; set; }
        public string[] runtimeSha256 { get; set; }
        public Target target { get; set; }
    }

    public sealed class Target
    {
        public long bytes { get; set; }
        public string sha256 { get; set; }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        var chinese = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh";
        var quiet = args.Length == 3 && args[2] == "--quiet";
        try
        {
            int parentId;
            if ((args.Length != 2 && !quiet) || !int.TryParse(args[0], out parentId) || parentId <= 0)
                throw new InvalidOperationException(chinese ? "请从日历设置中打开在线更新。" :
                    "Open the updater from Calendar settings.");
            var resources = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar);
            var stage = Path.GetFullPath(args[1]);
            var root = Directory.GetParent(resources).FullName;
            if (!String.Equals(Path.GetFileName(resources), "resources", StringComparison.OrdinalIgnoreCase) ||
                !String.Equals(Path.GetDirectoryName(stage), resources, StringComparison.OrdinalIgnoreCase) ||
                !StageName.IsMatch(Path.GetFileName(stage)))
                throw new InvalidDataException("Invalid update directory.");
            RequirePlainPath(resources);
            RequirePlainPath(stage);
            RequirePlainPath(Path.Combine(root, "portable.flag"));
            var request = ReadJson<Request>(Path.Combine(stage, "request.json"), 4096);
            chinese = request.locale == "zh-CN";
            if (quiet)
            {
                Install(parentId, root, resources, stage, request);
                return 0;
            }

            Application.EnableVisualStyles();
            var exitCode = 1;
            using (var progress = new Form {
                Text = chinese ? "iMoke Calendar 在线更新" : "iMoke Calendar Update",
                StartPosition = FormStartPosition.CenterScreen, FormBorderStyle = FormBorderStyle.FixedDialog,
                MaximizeBox = false, MinimizeBox = false, ControlBox = false, ClientSize = new Size(410, 108)
            })
            {
                progress.Controls.Add(new Label {
                    AutoSize = false, Bounds = new Rectangle(18, 18, 374, 33),
                    Text = chinese ? "正在验证并安装更新，完成后会重新打开日历。" :
                        "Verifying and installing the update. Calendar will reopen when it finishes."
                });
                progress.Controls.Add(new ProgressBar {
                    Bounds = new Rectangle(18, 68, 374, 18), Style = ProgressBarStyle.Marquee
                });
                progress.Shown += async delegate {
                    try
                    {
                        await Task.Run(() => Install(parentId, root, resources, stage, request));
                        exitCode = 0;
                    }
                    catch (Exception error)
                    {
                        Report(error, chinese, false);
                    }
                    finally { progress.Close(); }
                };
                Application.Run(progress);
            }
            return exitCode;
        }
        catch (Exception error)
        {
            Report(error, chinese, quiet);
            return 1;
        }
    }

    private static void Install(int parentId, string root, string resources, string stage, Request request)
    {
        var exe = Path.Combine(root, Product + ".exe");
        var current = Path.Combine(resources, "app.asar");
        var replacement = Path.Combine(stage, "app.asar");
        var backup = Path.Combine(resources, "app.asar.update-backup");
        var updateLock = Path.Combine(resources, ".imokecal-update.lock");
        RequirePlainPath(exe);
        RequirePlainPath(current);
        RequirePlainPath(replacement);
        if (File.Exists(backup)) RequirePlainPath(backup);
        if (File.Exists(updateLock)) RequirePlainPath(updateLock);

        var manifest = VerifiedManifest(stage);
        if (request.currentVersion == null || !VersionNumber.IsMatch(request.currentVersion) ||
            new Version(manifest.version).CompareTo(new Version(request.currentVersion)) <= 0 ||
            request.baseSha256 == null || !Hash.IsMatch(request.baseSha256))
            throw new InvalidDataException("The update does not match the current version.");
        if (!manifest.runtimeSha256.Contains(FileHash(exe)))
            throw new InvalidDataException("This package requires a different Windows runtime.");
        if (new FileInfo(replacement).Length != manifest.target.bytes || FileHash(replacement) != manifest.target.sha256)
            throw new InvalidDataException("The staged update failed verification.");

        using (new FileStream(updateLock, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
        {
            WaitForParent(parentId, exe);
            foreach (var process in Process.GetProcessesByName(Product))
            {
                using (process)
                {
                    if (!process.HasExited && String.Equals(process.MainModule.FileName, exe, StringComparison.OrdinalIgnoreCase))
                        throw new IOException("Close the calendar before installing this update.");
                }
            }
            if (FileHash(current) != request.baseSha256)
                throw new InvalidDataException("Another update changed the installed archive.");
            File.Replace(replacement, current, backup);
        }

        Process.Start(new ProcessStartInfo(exe) { WorkingDirectory = root, UseShellExecute = false });
        DeleteIfPresent(Path.Combine(stage, "request.json"));
        DeleteIfPresent(Path.Combine(stage, "latest.json"));
        try { Directory.Delete(stage); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static Manifest VerifiedManifest(string stage)
    {
        var signed = ReadJson<Dictionary<string, string>>(Path.Combine(stage, "latest.json"), 128 * 1024);
        var payload = Convert.FromBase64String(signed["payload"]);
        var signature = Convert.FromBase64String(signed["signature"]);
        using (var keyResource = Assembly.GetExecutingAssembly().GetManifestResourceStream("UpdatePublicKey"))
        using (var reader = new StreamReader(keyResource))
        using (var rsa = new RSACryptoServiceProvider(new CspParameters(24)))
        {
            var key = Json.Deserialize<Dictionary<string, string>>(reader.ReadToEnd());
            rsa.PersistKeyInCsp = false;
            rsa.ImportParameters(new RSAParameters { Modulus = Base64Url(key["n"]), Exponent = Base64Url(key["e"]) });
            if (!rsa.VerifyData(payload, CryptoConfig.MapNameToOID("SHA256"), signature))
                throw new InvalidDataException("The release signature is invalid.");
        }
        var manifest = Json.Deserialize<Manifest>(Encoding.UTF8.GetString(payload));
        if (manifest == null || manifest.schema != 1 || manifest.product != Product ||
            manifest.version == null || !VersionNumber.IsMatch(manifest.version) ||
            manifest.runtimeSha256 == null || manifest.runtimeSha256.Length < 1 || manifest.runtimeSha256.Length > 32 ||
            manifest.target == null || manifest.target.bytes < 1 || manifest.target.bytes > ArchiveLimit ||
            manifest.target.sha256 == null || !Hash.IsMatch(manifest.target.sha256))
            throw new InvalidDataException("Invalid signed update manifest.");
        return manifest;
    }

    private static void WaitForParent(int parentId, string expectedPath)
    {
        Process parent;
        try { parent = Process.GetProcessById(parentId); }
        catch (ArgumentException) { return; }
        using (parent)
        {
            if (!parent.HasExited && String.Equals(parent.MainModule.FileName, expectedPath, StringComparison.OrdinalIgnoreCase) &&
                !parent.WaitForExit(60000))
                throw new TimeoutException("Waiting for the calendar to exit timed out.");
        }
    }

    private static T ReadJson<T>(string file, int maxBytes)
    {
        RequirePlainPath(file);
        if (new FileInfo(file).Length > maxBytes) throw new InvalidDataException("Unexpected size of update metadata.");
        return Json.Deserialize<T>(File.ReadAllText(file, Encoding.UTF8));
    }

    private static void RequirePlainPath(string file)
    {
        if ((File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("The update location must be a regular file or directory.");
    }

    private static string FileHash(string file)
    {
        using (var input = File.OpenRead(file))
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
    }

    private static byte[] Base64Url(string value)
    {
        value = value.Replace('-', '+').Replace('_', '/');
        return Convert.FromBase64String(value.PadRight((value.Length + 3) / 4 * 4, '='));
    }

    private static void DeleteIfPresent(string file)
    {
        try { File.Delete(file); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static void Report(Exception error, bool chinese, bool quiet)
    {
        if (quiet) Console.Error.WriteLine(error.Message);
        else MessageBox.Show(error.Message, chinese ? "iMoke Calendar 更新" : "iMoke Calendar Update",
            MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }
}
