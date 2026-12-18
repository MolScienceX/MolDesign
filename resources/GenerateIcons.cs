using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

internal static class GenerateIcons
{
    private static readonly int[] Sizes = { 16, 24, 32, 48, 64, 128, 256 };

    private static byte[] PngBytes(SvgVectorDocument logo, int size)
    {
        using (Bitmap bitmap = new Bitmap(size, size, PixelFormat.Format32bppArgb))
        {
            using (Graphics graphics = Graphics.FromImage(bitmap))
            {
                graphics.SmoothingMode = SmoothingMode.AntiAlias;
                graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                graphics.ScaleTransform(size / logo.Width, size / logo.Height);
                logo.Draw(graphics);
            }
            using (MemoryStream stream = new MemoryStream())
            {
                bitmap.Save(stream, ImageFormat.Png);
                return stream.ToArray();
            }
        }
    }

    private static void WriteIco(string path, List<byte[]> images)
    {
        using (BinaryWriter writer = new BinaryWriter(File.Create(path)))
        {
            writer.Write((ushort)0);
            writer.Write((ushort)1);
            writer.Write((ushort)images.Count);
            int offset = 6 + images.Count * 16;
            for (int index = 0; index < images.Count; index++)
            {
                int size = Sizes[index];
                writer.Write((byte)(size == 256 ? 0 : size));
                writer.Write((byte)(size == 256 ? 0 : size));
                writer.Write((byte)0);
                writer.Write((byte)0);
                writer.Write((ushort)1);
                writer.Write((ushort)32);
                writer.Write(images[index].Length);
                writer.Write(offset);
                offset += images[index].Length;
            }
            foreach (byte[] image in images) writer.Write(image);
        }
    }

    private static int Main(string[] args)
    {
        if (args.Length != 2) return 2;
        SvgVectorDocument logo = new SvgVectorDocument(File.ReadAllText(args[0]));
        List<byte[]> images = new List<byte[]>();
        foreach (int size in Sizes) images.Add(PngBytes(logo, size));
        Directory.CreateDirectory(args[1]);
        WriteIco(Path.Combine(args[1], "icon.ico"), images);
        WriteIco(Path.Combine(args[1], "file-mold.ico"), images);
        File.WriteAllBytes(Path.Combine(args[1], "icon-preview.png"), images[images.Count - 1]);
        return 0;
    }
}
