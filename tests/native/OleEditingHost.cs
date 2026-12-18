using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class OleEditingHost
{
    private static string Read(Func<object> read)
    {
        try
        {
            object value = read();
            return value == null ? "<null>" : Convert.ToString(value);
        }
        catch (Exception error)
        {
            return "<error: " + error.GetType().Name + ": " + error.Message + ">";
        }
    }

    private static int CountOleObjects(string documentPath)
    {
        if (!File.Exists(documentPath)) return 0;
        using (ZipArchive archive = ZipFile.OpenRead(documentPath))
        {
            int count = 0;
            foreach (ZipArchiveEntry entry in archive.Entries)
            {
                if (entry.FullName.StartsWith("word/embeddings/", StringComparison.OrdinalIgnoreCase) &&
                    entry.FullName.EndsWith(".bin", StringComparison.OrdinalIgnoreCase))
                {
                    count++;
                }
            }
            return count;
        }
    }

    private static int CountPictures(string documentPath)
    {
        if (!File.Exists(documentPath)) return 0;
        using (ZipArchive archive = ZipFile.OpenRead(documentPath))
        {
            int count = 0;
            foreach (ZipArchiveEntry entry in archive.Entries)
            {
                if (entry.FullName.StartsWith("word/media/", StringComparison.OrdinalIgnoreCase) &&
                    !entry.FullName.EndsWith("/", StringComparison.Ordinal))
                {
                    count++;
                }
            }
            return count;
        }
    }

    private static void WriteDiagnostics(
        string stage,
        object application,
        object shape,
        string documentPath,
        string outputDirectory
    )
    {
        dynamic app = application;
        dynamic oleShape = shape;
        StringBuilder text = new StringBuilder();
        text.AppendLine("stage=" + stage);
        text.AppendLine("host.name=" + Read(() => app.Name));
        text.AppendLine("host.version=" + Read(() => app.Version));
        text.AppendLine("host.build=" + Read(() => app.Build));
        text.AppendLine("shape.type=" + Read(() => oleShape.Type));
        text.AppendLine("shape.width=" + Read(() => oleShape.Width));
        text.AppendLine("shape.height=" + Read(() => oleShape.Height));
        text.AppendLine("oleformat.progid=" + Read(() => oleShape.OLEFormat.ProgID));
        text.AppendLine("oleformat.classtype=" + Read(() => oleShape.OLEFormat.ClassType));
        text.AppendLine("document.path=" + documentPath);
        text.AppendLine("document.exists=" + File.Exists(documentPath));
        text.AppendLine("document.bytes=" + (File.Exists(documentPath) ? new FileInfo(documentPath).Length.ToString() : "0"));
        text.AppendLine("document.oleObjects=" + Read(() => CountOleObjects(documentPath)));
        text.AppendLine("document.pictures=" + Read(() => CountPictures(documentPath)));
        string formats = "<unavailable>";
        try
        {
            IDataObject data = Clipboard.GetDataObject();
            formats = data == null ? "<null>" : string.Join(", ", data.GetFormats());
        }
        catch (Exception error)
        {
            formats = "<error: " + error.GetType().Name + ": " + error.Message + ">";
        }
        text.AppendLine("clipboard.formats=" + formats);
        File.WriteAllText(
            Path.Combine(outputDirectory, "host-diagnostics-" + stage + ".txt"),
            text.ToString(),
            new UTF8Encoding(false)
        );
        string external = Environment.GetEnvironmentVariable("MOLDesign_HOST_DIAGNOSTICS");
        if (!string.IsNullOrEmpty(external))
        {
            Directory.CreateDirectory(external);
            File.WriteAllText(
                Path.Combine(external, "host-diagnostics-" + stage + ".txt"),
                text.ToString(),
                new UTF8Encoding(false)
            );
        }
        Console.WriteLine(
            "HOST DIAGNOSTICS stage=" + stage +
            " host=" + Read(() => app.Name) + " " + Read(() => app.Version) +
            " type=" + Read(() => oleShape.Type) +
            " progid=" + Read(() => oleShape.OLEFormat.ProgID) +
            " oleObjects=" + Read(() => CountOleObjects(documentPath)) +
            " pictures=" + Read(() => CountPictures(documentPath))
        );
    }

    private static T Retry<T>(Func<T> action)
    {
        for (int attempt = 0; attempt < 20; attempt++)
        {
            try
            {
                T result = action();
                if (result != null) return result;
            }
            catch (COMException error)
            {
                if (error.HResult != -2147418111 || attempt == 19) throw;
                Thread.Sleep(250);
            }
        }
        throw new InvalidOperationException("Office returned a null OLE object repeatedly");
    }

    private static void Retry(Action action)
    {
        for (int attempt = 0; attempt < 20; attempt++)
        {
            try
            {
                action();
                return;
            }
            catch (COMException error)
            {
                if (error.HResult != -2147418111 || attempt == 19) throw;
                Thread.Sleep(250);
            }
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 3) return 2;
        string outputDirectory = Path.GetFullPath(args[0]);
        string inspectorPath = Path.GetFullPath(args[1]);
        string mode = args[2];
        if (mode != "commit" && mode != "discard") return 2;
        string documentPath = Path.Combine(outputDirectory, "editing.docx");
        string readyPath = Path.Combine(outputDirectory, mode + ".ready");
        object application = null;
        object document = null;
        object shape = null;
        try
        {
            Directory.CreateDirectory(outputDirectory);
            Type type = Type.GetTypeFromProgID("Word.Application");
            application = Activator.CreateInstance(type);
            dynamic app = application;
            app.Visible = false;
            app.DisplayAlerts = 0;
            if (mode == "commit")
            {
                document = app.Documents.Add();
                dynamic doc = document;
                doc.Content.Paste();
                doc.SaveAs2(documentPath);
                try
                {
                    shape = Retry(() => doc.InlineShapes[1]);
                }
                catch (Exception error)
                {
                    WriteDiagnostics("after-paste-no-shape", application, null, documentPath, outputDirectory);
                    throw new InvalidOperationException("Paste did not create an InlineShape: " + error.Message, error);
                }
            }
            else
            {
                document = app.Documents.Open(documentPath);
                dynamic doc = document;
                try
                {
                    shape = doc.InlineShapes[1];
                }
                catch (Exception error)
                {
                    WriteDiagnostics("opened-no-shape", application, null, documentPath, outputDirectory);
                    throw new InvalidOperationException("Document has no InlineShape: " + error.Message, error);
                }
            }
            WriteDiagnostics(mode == "commit" ? "after-paste" : "opened", application, shape, documentPath, outputDirectory);
            dynamic oleShape = shape;
            int shapeType = Convert.ToInt32(oleShape.Type);
            if (shapeType != 1)
            {
                throw new InvalidOperationException(
                    "Host did not create an editable OLE object: InlineShape.Type=" + shapeType +
                    "; see host-diagnostics-" + (mode == "commit" ? "after-paste" : "opened") + ".txt"
                );
            }
            if (mode == "commit") oleShape.Width = oleShape.Width * 1.25;
            double beforeWidth = oleShape.Width;
            double beforeHeight = oleShape.Height;
            Console.WriteLine("Office stage: DoVerb " + mode);
            try
            {
                Retry((Action)(() => oleShape.OLEFormat.DoVerb()));
            }
            catch (Exception error)
            {
                WriteDiagnostics("activation-error", application, shape, documentPath, outputDirectory);
                File.WriteAllText(
                    Path.Combine(outputDirectory, "activation-error.txt"),
                    error.ToString(),
                    new UTF8Encoding(false)
                );
                throw new InvalidOperationException("OLE activation failed: " + error.Message, error);
            }
            WriteDiagnostics("after-activate", application, shape, documentPath, outputDirectory);

            bool ready = false;
            for (int attempt = 0; attempt < 240 && !ready; attempt++)
            {
                ready = File.Exists(readyPath);
                if (!ready) Thread.Sleep(250);
            }
            if (!ready) throw new TimeoutException("Timed out waiting for " + mode);
            Console.WriteLine("Office stage: Save " + mode);
            ((dynamic)document).Save();
            double afterWidth = oleShape.Width;
            double afterHeight = oleShape.Height;
            if (Math.Abs(afterWidth - beforeWidth) > 0.01 || Math.Abs(afterHeight - beforeHeight) > 0.01)
            {
                throw new InvalidOperationException("OLE frame extent changed: " + beforeWidth + "x" + beforeHeight + " -> " + afterWidth + "x" + afterHeight);
            }
            Console.WriteLine("PASS: Word " + mode + " saved; extent=" + afterWidth + "x" + afterHeight);
        }
        finally
        {
            if (shape != null) Marshal.FinalReleaseComObject(shape);
            if (document != null)
            {
                ((dynamic)document).Close(false);
                Marshal.FinalReleaseComObject(document);
            }
            if (application != null)
            {
                ((dynamic)application).Quit();
                Marshal.FinalReleaseComObject(application);
            }
            GC.Collect();
            GC.WaitForPendingFinalizers();
            string external = Environment.GetEnvironmentVariable("MOLDesign_HOST_DIAGNOSTICS");
            if (!string.IsNullOrEmpty(external) && File.Exists(documentPath))
            {
                Directory.CreateDirectory(external);
                File.Copy(documentPath, Path.Combine(external, "lifecycle-host.docx"), true);
            }
        }

        string payloadPath = Path.Combine(outputDirectory, mode + "-oleObject.bin");
        using (ZipArchive archive = ZipFile.OpenRead(documentPath))
        {
            ZipArchiveEntry entry = archive.GetEntry("word/embeddings/oleObject1.bin");
            if (entry == null) throw new InvalidOperationException("Embedded OLE payload not found");
            entry.ExtractToFile(payloadPath, true);
        }
        ProcessStartInfo startInfo = new ProcessStartInfo
        {
            FileName = inspectorPath,
            Arguments = "\"" + payloadPath + "\"",
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        using (Process inspector = Process.Start(startInfo))
        {
            string output = inspector.StandardOutput.ReadToEnd();
            string error = inspector.StandardError.ReadToEnd();
            if (!inspector.WaitForExit(30000))
            {
                inspector.Kill();
                throw new TimeoutException("OLE inspector timed out");
            }
            if (inspector.ExitCode != 0) throw new InvalidOperationException(error);
            File.WriteAllText(
                Path.Combine(outputDirectory, mode + ".ket"),
                output,
                new UTF8Encoding(false)
            );
        }
        return 0;
    }
}
