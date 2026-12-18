using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class Program
{
    private const uint CF_UNICODETEXT = 13;
    private const uint CF_ENHMETAFILE = 14;
    private const uint GMEM_MOVEABLE = 0x0002;

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool OpenClipboard(IntPtr hWndNewOwner);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool CloseClipboard();

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool EmptyClipboard();

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetClipboardData(uint uFormat, IntPtr hMem);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint EnumClipboardFormats(uint format);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClipboardFormatName(uint format, StringBuilder lpszFormatName, int cchMaxCount);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GlobalAlloc(uint uFlags, UIntPtr dwBytes);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GlobalLock(IntPtr hMem);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GlobalUnlock(IntPtr hMem);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern UIntPtr GlobalSize(IntPtr hMem);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GlobalFree(IntPtr hMem);

    [DllImport("gdi32.dll", SetLastError = true)]
    private static extern IntPtr CopyEnhMetaFile(IntPtr hemfSrc, string lpszFile);

    [DllImport("gdi32.dll", SetLastError = true)]
    private static extern bool DeleteEnhMetaFile(IntPtr hemf);

    [DllImport("user32.dll")]
    private static extern IntPtr GetClipboardData(uint uFormat);

    [DllImport("gdi32.dll", SetLastError = true)]
    private static extern uint GetEnhMetaFileBits(IntPtr hemf, uint cbBuf, byte[] lpData);


    private static readonly Dictionary<uint, string> StandardFormats = new Dictionary<uint, string>
    {
        { 1, "CF_TEXT" },
        { 2, "CF_BITMAP" },
        { 3, "CF_METAFILEPICT" },
        { 8, "CF_DIB" },
        { 13, "CF_UNICODETEXT" },
        { 14, "CF_ENHMETAFILE" },
        { 15, "CF_HDROP" },
        { 16, "CF_LOCALE" },
        { 17, "CF_DIBV5" }
    };

    [DataContract]
    private sealed class CopyRequest
    {
        [DataMember] public string CdxBase64 { get; set; }
        [DataMember] public string Cdxml { get; set; }
        [DataMember] public string Ket { get; set; }
        [DataMember] public string Mol { get; set; }
        [DataMember] public string Rxn { get; set; }
        [DataMember] public string Smiles { get; set; }
        [DataMember] public string Sdf { get; set; }
        [DataMember] public string Svg { get; set; }
    }

    [DataContract]
    private sealed class RenderRequest
    {
        [DataMember] public string Svg { get; set; }
        [DataMember] public string OutputPath { get; set; }
    }

    [DataContract]
    private sealed class DialogFilter
    {
        [DataMember] public string Name { get; set; }
        [DataMember] public string[] Extensions { get; set; }
    }

    [DataContract]
    private sealed class SaveDialogRequest
    {
        [DataMember] public string DefaultPath { get; set; }
        [DataMember] public DialogFilter[] Filters { get; set; }
        [DataMember] public string OwnerHandle { get; set; }
    }

    private sealed class WindowOwner : IWin32Window
    {
        internal WindowOwner(IntPtr handle) { Handle = handle; }
        public IntPtr Handle { get; private set; }
    }

    [DataContract]
    private sealed class TextRequest
    {
        [DataMember] public string Text { get; set; }
    }

    [DataContract]
    private sealed class OfficeRequest
    {
        [DataMember] public string DocumentPath { get; set; }
        [DataMember] public string MoleculePath { get; set; }
        [DataMember] public string IconPath { get; set; }
        [DataMember] public string Host { get; set; }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            Console.OutputEncoding = Encoding.UTF8;
            if (args.Length == 0)
            {
                throw new ArgumentException("缺少 Office 助手命令");
            }

            switch (args[0])
            {
                case "copy":
                    RunWithResponse<CopyRequest>(args, CopyToClipboard);
                    break;
                case "write-text":
                    RunWithResponse<TextRequest>(args, WriteTextClipboard);
                    break;
                case "render-emf":
                    RunWithResponse<RenderRequest>(args, RenderEmf);
                    break;
                case "inspect-clipboard":
                    InspectClipboard();
                    break;
                case "read-ket":
                    ReadKetClipboard();
                    break;
                case "inspect-emf":
                    InspectEmf();
                    break;
                case "paste-word":
                    RunWithResponse<OfficeRequest>(args, PasteWord);
                    break;
                case "insert-word":
                    RunWithResponse<OfficeRequest>(args, (request) => InsertOffice(request, "word"));
                    break;
                case "insert-powerpoint":
                    RunWithResponse<OfficeRequest>(args, (request) => InsertOffice(request, "powerpoint"));
                    break;
                case "inspect-office":
                    RunWithResponse<OfficeRequest>(args, InspectOffice);
                    break;
                case "save-dialog":
                    RunWithResponse<SaveDialogRequest>(args, ShowSaveDialog);
                    break;
                default:
                    throw new ArgumentException("不支持的 Office 助手命令：" + args[0]);
            }
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }

    private static void RunWithResponse<T>(string[] args, Action<T> action)
    {
        if (args.Length != 2)
        {
            throw new ArgumentException("命令需要一个 JSON 参数文件");
        }
        using (FileStream stream = File.OpenRead(args[1]))
        {
            DataContractJsonSerializer serializer = new DataContractJsonSerializer(typeof(T));
            action((T)serializer.ReadObject(stream));
        }
    }

    private static void ShowSaveDialog(SaveDialogRequest request)
    {
        if (request.Filters == null || request.Filters.Length == 0)
        {
            throw new ArgumentException("保存对话框缺少文件类型");
        }
        using (SaveFileDialog dialog = new SaveFileDialog())
        {
            dialog.Title = "另存为";
            dialog.AddExtension = true;
            dialog.AutoUpgradeEnabled = true;
            dialog.OverwritePrompt = true;
            dialog.SupportMultiDottedExtensions = true;
            dialog.Filter = string.Join("|", Array.ConvertAll(request.Filters, filter =>
            {
                string patterns = string.Join(";", Array.ConvertAll(filter.Extensions,
                    extension => extension == "*" ? "*.*" : "*." + extension));
                return filter.Name + " (" + patterns + ")|" + patterns;
            }));
            string defaultPath = Path.GetFullPath(request.DefaultPath ?? "未命名.mol");
            string directory = Path.GetDirectoryName(defaultPath);
            if (!string.IsNullOrEmpty(directory) && Directory.Exists(directory))
            {
                dialog.InitialDirectory = directory;
                dialog.FileName = Path.GetFileName(defaultPath);
            }
            else
            {
                dialog.FileName = defaultPath;
            }

            DialogResult result;
            if (!string.IsNullOrEmpty(request.OwnerHandle))
            {
                ulong handle = ulong.Parse(request.OwnerHandle, System.Globalization.NumberStyles.HexNumber);
                result = dialog.ShowDialog(new WindowOwner(new IntPtr((long)handle)));
            }
            else
            {
                result = dialog.ShowDialog();
            }
            bool canceled = result != DialogResult.OK || string.IsNullOrEmpty(dialog.FileName);
            Console.WriteLine("{\"canceled\":" + (canceled ? "true" : "false") +
                ",\"filePath\":\"" + EscapeJson(canceled ? "" : dialog.FileName) +
                "\",\"filterIndex\":" + dialog.FilterIndex + "}");
        }
    }

    private static void WriteTextClipboard(TextRequest request)
    {
        if (!OpenClipboard(IntPtr.Zero)) throw new InvalidOperationException("无法打开 Windows 剪贴板");
        try
        {
            if (!EmptyClipboard()) throw new InvalidOperationException("无法清空 Windows 剪贴板");
            SetClipboardBytes(13, Encoding.Unicode.GetBytes((request.Text ?? string.Empty) + "\0"));
        }
        finally
        {
            CloseClipboard();
        }
    }

    private static void CopyToClipboard(CopyRequest request)
    {
        if (!OpenClipboard(IntPtr.Zero))
        {
            throw new InvalidOperationException("无法打开 Windows 剪贴板");
        }
        try
        {
            if (!EmptyClipboard())
            {
                throw new InvalidOperationException("无法清空 Windows 剪贴板");
            }

            SetTextIfPresent("SMILES", request.Smiles);
            SetTextIfPresent("MOL", request.Mol);
            SetTextIfPresent("RXN", request.Rxn);
            SetTextIfPresent("SDF", request.Sdf);
            SetTextIfPresent("KET", request.Ket);
            SetTextIfPresent("CDXML", request.Cdxml);
            if (!string.IsNullOrEmpty(request.CdxBase64))
            {
                SetClipboardBytes(RegisterFormat("ChemDraw"), Convert.FromBase64String(request.CdxBase64));
                SetClipboardBytes(RegisterFormat("CDX"), Convert.FromBase64String(request.CdxBase64));
            }
            if (!string.IsNullOrEmpty(request.Svg))
            {
                SetEmf(request.Svg);
            }
        }
        finally
        {
            CloseClipboard();
        }
    }

    private static void SetTextIfPresent(string format, string value)
    {
        if (!string.IsNullOrEmpty(value))
        {
            SetClipboardBytes(RegisterFormat(format), Encoding.UTF8.GetBytes(value + "\0"));
        }
    }

    private static uint RegisterFormat(string name)
    {
        uint format = RegisterClipboardFormat(name);
        if (format == 0)
        {
            throw new InvalidOperationException("无法注册剪贴板格式：" + name);
        }
        return format;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern uint RegisterClipboardFormat(string lpszFormat);

    private static void SetClipboardBytes(uint format, byte[] bytes)
    {
        IntPtr memory = GlobalAlloc(GMEM_MOVEABLE, (UIntPtr)bytes.Length);
        if (memory == IntPtr.Zero)
        {
            throw new InvalidOperationException("无法分配剪贴板内存");
        }
        IntPtr destination = GlobalLock(memory);
        if (destination == IntPtr.Zero)
        {
            GlobalFree(memory);
            throw new InvalidOperationException("无法锁定剪贴板内存");
        }
        Marshal.Copy(bytes, 0, destination, bytes.Length);
        GlobalUnlock(memory);
        if (SetClipboardData(format, memory) == IntPtr.Zero)
        {
            GlobalFree(memory);
            throw new InvalidOperationException("写入剪贴板格式失败：" + format);
        }
    }

    private static Metafile CreateMetafile(string path, RectangleF bounds)
    {
        using (Bitmap reference = new Bitmap(1, 1))
        {
            reference.SetResolution(96, 96);
            using (Graphics graphics = Graphics.FromImage(reference))
            {
                IntPtr hdc = graphics.GetHdc();
                try
                {
                    return new Metafile(path, hdc, bounds, MetafileFrameUnit.Pixel, EmfType.EmfPlusDual);
                }
                finally
                {
                    graphics.ReleaseHdc(hdc);
                }
            }
        }
    }

    private static void RenderEmf(RenderRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.OutputPath))
        {
            throw new ArgumentException("EMF 输出路径不能为空");
        }
        string outputPath = Path.GetFullPath(request.OutputPath);
        string directory = Path.GetDirectoryName(outputPath);
        if (string.IsNullOrEmpty(directory) || !Directory.Exists(directory))
        {
            throw new DirectoryNotFoundException("EMF 输出目录不存在");
        }
        string temporaryPath = outputPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        IntPtr handle = IntPtr.Zero;
        try
        {
            SvgVectorDocument document = new SvgVectorDocument(request.Svg);
            RectangleF bounds = new RectangleF(0, 0, document.Width, document.Height);
            using (Metafile metafile = CreateMetafile(temporaryPath, bounds))
            {
                using (Graphics canvas = Graphics.FromImage(metafile))
                {
                    document.Draw(canvas);
                }
                handle = metafile.GetHenhmetafile();
            }
            if (handle != IntPtr.Zero)
            {
                DeleteEnhMetaFile(handle);
                handle = IntPtr.Zero;
            }
            File.Copy(temporaryPath, outputPath, true);
            Console.WriteLine("{\"outputPath\":\"" + EscapeJson(outputPath) + "\"}");
        }
        finally
        {
            if (handle != IntPtr.Zero)
            {
                DeleteEnhMetaFile(handle);
            }
            if (File.Exists(temporaryPath))
            {
                File.Delete(temporaryPath);
            }
        }
    }

    private static void SetEmf(string svg)
    {
        string temporaryPath = Path.Combine(Path.GetTempPath(), "moldesign-" + Guid.NewGuid().ToString("N") + ".emf");
        IntPtr handle = IntPtr.Zero;
        try
        {
            SvgVectorDocument document = new SvgVectorDocument(svg);
            RectangleF bounds = new RectangleF(0, 0, document.Width, document.Height);
            using (Metafile metafile = CreateMetafile(temporaryPath, bounds))
            {
                using (Graphics canvas = Graphics.FromImage(metafile))
                {
                    document.Draw(canvas);
                }
                handle = metafile.GetHenhmetafile();
                IntPtr copy = CopyEnhMetaFile(handle, null);
                if (copy == IntPtr.Zero || SetClipboardData(CF_ENHMETAFILE, copy) == IntPtr.Zero)
                {
                    if (copy != IntPtr.Zero)
                    {
                        DeleteEnhMetaFile(copy);
                    }
                    throw new InvalidOperationException("无法写入 EMF 剪贴板格式");
                }
            }
        }
        finally
        {
            if (handle != IntPtr.Zero)
            {
                DeleteEnhMetaFile(handle);
            }
            if (File.Exists(temporaryPath))
            {
                File.Delete(temporaryPath);
            }
        }
    }

    private static void InspectClipboard()
    {
        if (!OpenClipboard(IntPtr.Zero))
        {
            throw new InvalidOperationException("无法打开 Windows 剪贴板");
        }
        try
        {
            List<string> formats = new List<string>();
            uint format = 0;
            while ((format = EnumClipboardFormats(format)) != 0)
            {
                string standardName;
                if (StandardFormats.TryGetValue(format, out standardName))
                {
                    formats.Add(standardName);
                    continue;
                }
                StringBuilder name = new StringBuilder(256);
                if (GetClipboardFormatName(format, name, name.Capacity) > 0)
                {
                    formats.Add(name.ToString());
                }
                else
                {
                    formats.Add(format.ToString());
                }
            }
            Console.WriteLine("[" + string.Join(",", formats.ConvertAll((item) => "\"" + item + "\"").ToArray()) + "]");
        }
        finally
        {
            CloseClipboard();
        }
    }

    private static void ReadKetClipboard()
    {
        if (!OpenClipboard(IntPtr.Zero))
        {
            throw new InvalidOperationException("无法打开 Windows 剪贴板");
        }
        try
        {
            IntPtr handle = GetClipboardData(RegisterFormat("KET"));
            if (handle == IntPtr.Zero)
            {
                Console.WriteLine("{\"ket\":\"\"}");
                return;
            }
            IntPtr content = GlobalLock(handle);
            if (content == IntPtr.Zero)
            {
                throw new InvalidOperationException("无法读取剪贴板 KET 内容");
            }
            try
            {
                const int maxBytes = 16 * 1024 * 1024;
                int limit = (int)Math.Min(GlobalSize(handle).ToUInt64(), (ulong)maxBytes + 1);
                List<byte> bytes = new List<byte>();
                for (int index = 0; index < limit; index += 1)
                {
                    byte value = Marshal.ReadByte(content, index);
                    if (value == 0)
                    {
                        break;
                    }
                    bytes.Add(value);
                }
                if (bytes.Count > maxBytes)
                {
                    throw new InvalidOperationException("剪贴板 KET 内容超过 16 MiB 大小限制");
                }
                Console.WriteLine("{\"ket\":\"" + EscapeJson(Encoding.UTF8.GetString(bytes.ToArray())) + "\"}");
            }
            finally
            {
                GlobalUnlock(handle);
            }
        }
        finally
        {
            CloseClipboard();
        }
    }

    private static void InspectEmf()
    {
        if (!OpenClipboard(IntPtr.Zero))
        {
            throw new InvalidOperationException("无法打开 Windows 剪贴板");
        }
        try
        {
            IntPtr handle = GetClipboardData(CF_ENHMETAFILE);
            if (handle == IntPtr.Zero)
            {
                throw new InvalidOperationException("剪贴板中没有 EMF 图像");
            }
            uint size = GetEnhMetaFileBits(handle, 0, null);
            byte[] bytes = new byte[size];
            if (size == 0 || GetEnhMetaFileBits(handle, size, bytes) != size)
            {
                throw new InvalidOperationException("无法读取 EMF 图像记录");
            }

            int recordCount = 0;
            int rasterRecords = 0;
            int offset = 0;
            while (offset + 8 <= bytes.Length)
            {
                int type = BitConverter.ToInt32(bytes, offset);
                int recordSize = BitConverter.ToInt32(bytes, offset + 4);
                if (recordSize < 8 || offset + recordSize > bytes.Length)
                {
                    throw new InvalidOperationException("EMF 图像记录损坏");
                }
                recordCount++;
                if (HasRasterImagePayload(bytes, offset, type, recordSize))
                {
                    rasterRecords++;
                }
                if (type == 70)
                {
                    rasterRecords += CountEmfPlusRasterRecords(bytes, offset, recordSize);
                }
                offset += recordSize;
            }
            int frameWidth = bytes.Length >= 88 ? BitConverter.ToInt32(bytes, 32) - BitConverter.ToInt32(bytes, 24) : 0;
            int frameHeight = bytes.Length >= 88 ? BitConverter.ToInt32(bytes, 36) - BitConverter.ToInt32(bytes, 28) : 0;
            int boundsWidth = bytes.Length >= 88 ? BitConverter.ToInt32(bytes, 16) - BitConverter.ToInt32(bytes, 8) : 0;
            int boundsHeight = bytes.Length >= 88 ? BitConverter.ToInt32(bytes, 20) - BitConverter.ToInt32(bytes, 12) : 0;
            int deviceWidth = bytes.Length >= 88 ? BitConverter.ToInt32(bytes, 72) : 0;
            int deviceHeight = bytes.Length >= 88 ? BitConverter.ToInt32(bytes, 76) : 0;
            int millimeterWidth = bytes.Length >= 88 ? BitConverter.ToInt32(bytes, 80) : 0;
            int millimeterHeight = bytes.Length >= 88 ? BitConverter.ToInt32(bytes, 84) : 0;
            Console.WriteLine(
                "{\"bytes\":" + bytes.Length +
                ",\"recordCount\":" + recordCount +
                ",\"rasterRecords\":" + rasterRecords +
                ",\"boundsWidth\":" + boundsWidth +
                ",\"boundsHeight\":" + boundsHeight +
                ",\"deviceWidth\":" + deviceWidth +
                ",\"deviceHeight\":" + deviceHeight +
                ",\"millimeterWidth\":" + millimeterWidth +
                ",\"millimeterHeight\":" + millimeterHeight +
                ",\"frameWidth\":" + frameWidth +
                ",\"frameHeight\":" + frameHeight + "}"
            );
        }
        finally
        {
            CloseClipboard();
        }
    }

    private static bool HasRasterImagePayload(byte[] bytes, int offset, int type, int recordSize)
    {
        if (type == 80 || type == 81 || type == 114)
        {
            return true;
        }
        if (type < 76 || type > 79)
        {
            return false;
        }
        return recordSize < 100 ||
            BitConverter.ToInt32(bytes, offset + 88) > 0 ||
            BitConverter.ToInt32(bytes, offset + 96) > 0;
    }

    private static int CountEmfPlusRasterRecords(byte[] bytes, int offset, int recordSize)
    {
        int dataSize = BitConverter.ToInt32(bytes, offset + 8);
        int dataStart = offset + 12;
        int dataEnd = dataStart + dataSize;
        if (dataSize < 4 || dataEnd > offset + recordSize ||
            BitConverter.ToInt32(bytes, dataStart) != 0x2B464D45)
        {
            return 0;
        }

        int rasterRecords = 0;
        int position = dataStart + 4;
        while (position + 12 <= dataEnd)
        {
            ushort type = BitConverter.ToUInt16(bytes, position);
            int size = BitConverter.ToInt32(bytes, position + 4);
            if (size < 12 || position + size > dataEnd)
            {
                throw new InvalidOperationException("EMF+ 图像记录损坏");
            }
            if (type == 0x401A || type == 0x401B)
            {
                rasterRecords++;
            }
            position += size;
        }
        return rasterRecords;
    }

    private static void InsertOffice(OfficeRequest request, string host)
    {
        RequireFile(request.MoleculePath, "分子文档");
        string documentPath = Path.GetFullPath(request.DocumentPath);
        string iconPath = Path.GetFullPath(request.IconPath);
        RequireFile(iconPath, "图标");
        if (File.Exists(documentPath))
        {
            File.Delete(documentPath);
        }

        if (host == "word")
        {
            InsertWord(documentPath, request.MoleculePath, iconPath);
        }
        else if (host == "powerpoint")
        {
            InsertPowerPoint(documentPath, request.MoleculePath, iconPath);
        }
        else
        {
            throw new ArgumentException("不支持的 Office 宿主：" + host);
        }
        Console.WriteLine("{\"documentPath\":\"" + EscapeJson(documentPath) + "\"}");
    }

    private static void PasteWord(OfficeRequest request)
    {
        string documentPath = Path.GetFullPath(request.DocumentPath);
        object application = null;
        object document = null;
        try
        {
            application = CreateOfficeApplication("Word.Application");
            dynamic app = application;
            app.Visible = false;
            app.DisplayAlerts = 0;
            document = app.Documents.Add();
            dynamic doc = document;
            doc.Content.Paste();
            if (doc.InlineShapes.Count != 1)
            {
                throw new InvalidOperationException("Word 剪贴板对象数量不正确：" + doc.InlineShapes.Count);
            }
            dynamic shape = doc.InlineShapes[1];
            doc.SaveAs2(documentPath);
            string progId = shape.Type == 3 ? "" : shape.OLEFormat.ProgID;
            Console.WriteLine("{\"progId\":\"" + EscapeJson(progId) + "\"}");
            FinalRelease(shape);
        }
        finally
        {
            if (document != null)
            {
                dynamic doc = document;
                doc.Close(false);
                FinalRelease(document);
            }
            if (application != null)
            {
                dynamic app = application;
                app.Quit();
                FinalRelease(application);
            }
        }
    }

    private static void InsertWord(string documentPath, string moleculePath, string iconPath)
    {
        object application = null;
        object document = null;
        try
        {
            application = CreateOfficeApplication("Word.Application");
            dynamic app = application;
            app.Visible = false;
            app.DisplayAlerts = 0;
            document = app.Documents.Add();
            dynamic doc = document;
            dynamic shape = doc.InlineShapes.AddOLEObject(
                FileName: moleculePath,
                DisplayAsIcon: true,
                IconFileName: iconPath,
                IconLabel: "MolDesign 分子文档"
            );
            doc.SaveAs2(documentPath);
            FinalRelease(shape);
        }
        finally
        {
            if (document != null)
            {
                dynamic doc = document;
                doc.Close(false);
                FinalRelease(document);
            }
            if (application != null)
            {
                dynamic app = application;
                app.Quit();
                FinalRelease(application);
            }
        }
    }

    private static void InsertPowerPoint(string documentPath, string moleculePath, string iconPath)
    {
        object application = null;
        object presentation = null;
        object slide = null;
        try
        {
            application = CreateOfficeApplication("PowerPoint.Application");
            dynamic app = application;
            app.DisplayAlerts = 1;
            presentation = app.Presentations.Add(WithWindow: false);
            dynamic pres = presentation;
            slide = pres.Slides.Add(1, 12);
            dynamic currentSlide = slide;
            dynamic shape = currentSlide.Shapes.AddOLEObject(
                FileName: moleculePath,
                DisplayAsIcon: true,
                IconFileName: iconPath,
                IconLabel: "MolDesign 分子文档"
            );
            pres.SaveAs(documentPath);
            pres.Saved = true;
            FinalRelease(shape);
        }
        finally
        {
            if (slide != null)
            {
                FinalRelease(slide);
            }
            if (presentation != null)
            {
                dynamic pres = presentation;
                pres.Close();
                FinalRelease(presentation);
            }
            if (application != null)
            {
                dynamic app = application;
                app.Quit();
                FinalRelease(application);
            }
        }
    }

    private static object CreateOfficeApplication(string progId)
    {
        Type type = Type.GetTypeFromProgID(progId);
        if (type == null)
        {
            throw new InvalidOperationException("未安装或未注册 Office：" + progId);
        }
        return Activator.CreateInstance(type);
    }

    private static void InspectOffice(OfficeRequest request)
    {
        RequireFile(request.DocumentPath, "Office 文档");
        if (request.Host == "word")
        {
            InspectWord(request.DocumentPath);
        }
        else if (request.Host == "powerpoint")
        {
            InspectPowerPoint(request.DocumentPath);
        }
        else
        {
            throw new ArgumentException("不支持的 Office 宿主：" + request.Host);
        }
    }

    private static void InspectWord(string documentPath)
    {
        object application = null;
        object document = null;
        try
        {
            application = CreateOfficeApplication("Word.Application");
            dynamic app = application;
            app.Visible = false;
            app.DisplayAlerts = 0;
            document = app.Documents.Open(documentPath, ReadOnly: true);
            dynamic doc = document;
            int count = doc.InlineShapes.Count;
            dynamic shape = count > 0 ? doc.InlineShapes[1] : null;
            string progId = count > 0 && shape.Type != 3 ? shape.OLEFormat.ProgID : "";
            double width = count > 0 ? shape.Width : 0;
            double height = count > 0 ? shape.Height : 0;
            Console.WriteLine("{\"host\":\"word\",\"inlineShapes\":" + count + ",\"progId\":\"" + EscapeJson(progId) + "\",\"width\":" + width.ToString(System.Globalization.CultureInfo.InvariantCulture) + ",\"height\":" + height.ToString(System.Globalization.CultureInfo.InvariantCulture) + "}");
        }
        finally
        {
            if (document != null)
            {
                dynamic doc = document;
                doc.Close(false);
                FinalRelease(document);
            }
            if (application != null)
            {
                dynamic app = application;
                app.Quit();
                FinalRelease(application);
            }
        }
    }

    private static void InspectPowerPoint(string documentPath)
    {
        object application = null;
        object presentation = null;
        try
        {
            application = CreateOfficeApplication("PowerPoint.Application");
            dynamic app = application;
            app.DisplayAlerts = 1;
            presentation = app.Presentations.Open(documentPath, ReadOnly: true, WithWindow: false);
            dynamic pres = presentation;
            int count = pres.Slides[1].Shapes.Count;
            string progId = count > 0 ? pres.Slides[1].Shapes[1].OLEFormat.ProgID : "";
            double width = count > 0 ? pres.Slides[1].Shapes[1].Width : 0;
            double height = count > 0 ? pres.Slides[1].Shapes[1].Height : 0;
            Console.WriteLine("{\"host\":\"powerpoint\",\"shapes\":" + count + ",\"progId\":\"" + EscapeJson(progId) + "\",\"width\":" + width.ToString(System.Globalization.CultureInfo.InvariantCulture) + ",\"height\":" + height.ToString(System.Globalization.CultureInfo.InvariantCulture) + "}");
        }
        finally
        {
            if (presentation != null)
            {
                dynamic pres = presentation;
                pres.Saved = true;
                pres.Close();
                FinalRelease(presentation);
            }
            if (application != null)
            {
                dynamic app = application;
                app.Quit();
                FinalRelease(application);
            }
        }
    }

    private static void RequireFile(string path, string description)
    {
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
        {
            throw new FileNotFoundException(description + "不存在：" + path);
        }
    }

    private static void FinalRelease(object value)
    {
        if (value != null && Marshal.IsComObject(value))
        {
            Marshal.FinalReleaseComObject(value);
        }
    }

    private static string EscapeJson(string value)
    {
        StringBuilder escaped = new StringBuilder();
        foreach (char character in value ?? "")
        {
            switch (character)
            {
                case '\\': escaped.Append("\\\\"); break;
                case '\"': escaped.Append("\\\""); break;
                case '\r': escaped.Append("\\r"); break;
                case '\n': escaped.Append("\\n"); break;
                case '\t': escaped.Append("\\t"); break;
                case '\b': escaped.Append("\\b"); break;
                case '\f': escaped.Append("\\f"); break;
                default:
                    if (character < 32)
                    {
                        escaped.Append("\\u").Append(((int)character).ToString("x4"));
                    }
                    else
                    {
                        escaped.Append(character);
                    }
                    break;
            }
        }
        return escaped.ToString();
    }
}
