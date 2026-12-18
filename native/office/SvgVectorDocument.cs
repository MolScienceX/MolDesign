using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Text.RegularExpressions;
using System.Xml;

internal sealed class SvgVectorDocument
{
    private const string XLinkNamespace = "http://www.w3.org/1999/xlink";
    private static readonly Regex NumberPattern = new Regex(
        @"[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?",
        RegexOptions.Compiled
    );
    private static readonly Regex TransformPattern = new Regex(
        @"([a-zA-Z]+)\s*\(([^)]*)\)",
        RegexOptions.Compiled
    );

    private readonly XmlElement root;
    private readonly Dictionary<string, XmlElement> definitions = new Dictionary<string, XmlElement>();
    private readonly float viewX;
    private readonly float viewY;
    private readonly float viewWidth;
    private readonly float viewHeight;

    internal SvgVectorDocument(string svg)
    {
        if (string.IsNullOrWhiteSpace(svg))
        {
            throw new ArgumentException("SVG 内容不能为空");
        }

        XmlDocument document = new XmlDocument { PreserveWhitespace = true };
        using (XmlReader reader = XmlReader.Create(
            new StringReader(svg),
            new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null }
        ))
        {
            document.Load(reader);
        }
        root = document.DocumentElement;
        if (root == null || root.LocalName != "svg")
        {
            throw new ArgumentException("图像不是有效的 SVG 文档");
        }

        foreach (XmlNode node in root.GetElementsByTagName("*"))
        {
            XmlElement element = node as XmlElement;
            if (element != null && !string.IsNullOrEmpty(element.GetAttribute("id")))
            {
                definitions[element.GetAttribute("id")] = element;
            }
        }

        string[] viewBox = Numbers(root.GetAttribute("viewBox"));
        viewX = viewBox.Length == 4 ? Parse(viewBox[0]) : 0;
        viewY = viewBox.Length == 4 ? Parse(viewBox[1]) : 0;
        viewWidth = viewBox.Length == 4 ? Parse(viewBox[2]) : ParseLength(root.GetAttribute("width"), 800);
        viewHeight = viewBox.Length == 4 ? Parse(viewBox[3]) : ParseLength(root.GetAttribute("height"), 600);
        Width = ParseLength(root.GetAttribute("width"), viewWidth);
        Height = ParseLength(root.GetAttribute("height"), viewHeight);
        if (viewWidth <= 0 || viewHeight <= 0 || Width <= 0 || Height <= 0)
        {
            throw new ArgumentException("SVG 尺寸必须大于零");
        }
    }

    internal float Width { get; private set; }
    internal float Height { get; private set; }

    internal void Draw(Graphics graphics)
    {
        graphics.SmoothingMode = SmoothingMode.AntiAlias;
        graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
        using (Matrix viewTransform = new Matrix(
            Width / viewWidth,
            0,
            0,
            Height / viewHeight,
            -viewX * Width / viewWidth,
            -viewY * Height / viewHeight
        ))
        {
            graphics.MultiplyTransform(viewTransform);
        }
        DrawChildren(root, graphics, new SvgStyle(definitions), 0);
    }

    private void DrawChildren(XmlElement parent, Graphics graphics, SvgStyle parentStyle, int depth)
    {
        foreach (XmlNode node in parent.ChildNodes)
        {
            XmlElement element = node as XmlElement;
            if (element != null)
            {
                DrawElement(element, graphics, parentStyle, depth + 1);
            }
        }
    }

    private void DrawElement(XmlElement element, Graphics graphics, SvgStyle parentStyle, int depth)
    {
        if (depth > 64)
        {
            throw new ArgumentException("SVG 引用嵌套过深");
        }
        if (element.LocalName == "defs" || element.LocalName == "metadata" ||
            element.LocalName == "title" || element.LocalName == "desc")
        {
            return;
        }

        SvgStyle style = parentStyle.For(element);
        GraphicsState state = graphics.Save();
        try
        {
            using (Matrix transform = ParseTransform(element.GetAttribute("transform")))
            {
                graphics.MultiplyTransform(transform);
            }

            switch (element.LocalName)
            {
                case "g":
                case "svg":
                case "a":
                    DrawChildren(element, graphics, style, depth);
                    break;
                case "use":
                    DrawUse(element, graphics, style, depth);
                    break;
                case "path":
                    using (GraphicsPath path = ParsePath(element.GetAttribute("d")))
                    {
                        PaintPath(graphics, path, style);
                    }
                    break;
                case "rect":
                    DrawRectangle(element, graphics, style);
                    break;
                case "line":
                    DrawLine(element, graphics, style);
                    break;
                case "polyline":
                case "polygon":
                    DrawPolyline(element, graphics, style, element.LocalName == "polygon");
                    break;
                case "circle":
                case "ellipse":
                    DrawEllipse(element, graphics, style);
                    break;
                case "text":
                    DrawText(element, graphics, style);
                    break;
                case "image":
                    throw new ArgumentException("SVG 中含位图图像，已拒绝生成伪矢量 EMF");
                default:
                    DrawChildren(element, graphics, style, depth);
                    break;
            }
        }
        finally
        {
            graphics.Restore(state);
        }
    }

    private void DrawUse(XmlElement element, Graphics graphics, SvgStyle style, int depth)
    {
        string href = element.GetAttribute("href", XLinkNamespace);
        if (string.IsNullOrEmpty(href))
        {
            href = element.GetAttribute("href");
        }
        if (!href.StartsWith("#", StringComparison.Ordinal) || !definitions.ContainsKey(href.Substring(1)))
        {
            throw new ArgumentException("SVG 包含无法解析的外部引用：" + href);
        }

        GraphicsState state = graphics.Save();
        try
        {
            using (Matrix offset = new Matrix())
            {
                offset.Translate(Attribute(element, "x", 0), Attribute(element, "y", 0));
                graphics.MultiplyTransform(offset);
            }
            DrawElement(definitions[href.Substring(1)], graphics, style, depth + 1);
        }
        finally
        {
            graphics.Restore(state);
        }
    }

    private static void PaintPath(Graphics graphics, GraphicsPath path, SvgStyle style)
    {
        if (path.PointCount == 0)
        {
            return;
        }
        if (!style.IsNone(style.Fill))
        {
            using (SolidBrush brush = new SolidBrush(style.Color(style.Fill, style.FillOpacity)))
            {
                graphics.FillPath(brush, path);
            }
        }
        if (!style.IsNone(style.Stroke) && style.StrokeWidth > 0)
        {
            using (Pen pen = style.CreatePen())
            {
                graphics.DrawPath(pen, path);
            }
        }
    }

    private static void DrawRectangle(XmlElement element, Graphics graphics, SvgStyle style)
    {
        float x = Attribute(element, "x", 0);
        float y = Attribute(element, "y", 0);
        float width = Attribute(element, "width", 0);
        float height = Attribute(element, "height", 0);
        if (width <= 0 || height <= 0)
        {
            return;
        }
        using (GraphicsPath path = new GraphicsPath(FillMode.Winding))
        {
            path.AddRectangle(new RectangleF(x, y, width, height));
            PaintPath(graphics, path, style);
        }
    }

    private static void DrawLine(XmlElement element, Graphics graphics, SvgStyle style)
    {
        if (style.IsNone(style.Stroke) || style.StrokeWidth <= 0)
        {
            return;
        }
        using (Pen pen = style.CreatePen())
        {
            graphics.DrawLine(
                pen,
                Attribute(element, "x1", 0),
                Attribute(element, "y1", 0),
                Attribute(element, "x2", 0),
                Attribute(element, "y2", 0)
            );
        }
    }

    private static void DrawPolyline(XmlElement element, Graphics graphics, SvgStyle style, bool closed)
    {
        string[] numbers = Numbers(element.GetAttribute("points"));
        if (numbers.Length < 4)
        {
            return;
        }
        List<PointF> points = new List<PointF>();
        for (int index = 0; index + 1 < numbers.Length; index += 2)
        {
            points.Add(new PointF(Parse(numbers[index]), Parse(numbers[index + 1])));
        }
        using (GraphicsPath path = new GraphicsPath(FillMode.Winding))
        {
            path.AddLines(points.ToArray());
            if (closed)
            {
                path.CloseFigure();
            }
            PaintPath(graphics, path, style);
        }
    }

    private static void DrawEllipse(XmlElement element, Graphics graphics, SvgStyle style)
    {
        float centerX = Attribute(element, "cx", 0);
        float centerY = Attribute(element, "cy", 0);
        float radiusX = element.LocalName == "circle"
            ? Attribute(element, "r", 0)
            : Attribute(element, "rx", 0);
        float radiusY = element.LocalName == "circle"
            ? Attribute(element, "r", 0)
            : Attribute(element, "ry", 0);
        if (radiusX <= 0 || radiusY <= 0)
        {
            return;
        }
        using (GraphicsPath path = new GraphicsPath(FillMode.Winding))
        {
            path.AddEllipse(centerX - radiusX, centerY - radiusY, radiusX * 2, radiusY * 2);
            PaintPath(graphics, path, style);
        }
    }

    private sealed class TextRun
    {
        internal string Text;
        internal SvgStyle Style;
        internal float? X;
        internal float? Y;
        internal float Dx;
        internal float Dy;
    }

    private static void DrawText(XmlElement element, Graphics graphics, SvgStyle style)
    {
        if (style.IsNone(style.Fill))
        {
            return;
        }
        List<TextRun> runs = new List<TextRun>();
        CollectTextRuns(element, style, runs, null, null, 0, 0);
        TrimTrailingSpace(runs);
        if (runs.Count == 0)
        {
            return;
        }

        float penX = Attribute(element, "x", 0) + Attribute(element, "dx", 0);
        float penY = Attribute(element, "y", 0) + Attribute(element, "dy", 0);
        int index = 0;
        while (index < runs.Count)
        {
            TextRun first = runs[index];
            float startX = (first.X.HasValue ? first.X.Value : penX) + first.Dx;
            float startY = (first.Y.HasValue ? first.Y.Value : penY) + first.Dy;
            string anchor = first.Style.TextAnchor;

            // A new absolute position or a different anchor starts a new SVG text
            // chunk. dx/dy stay inside the chunk and move the writing position.
            List<TextRun> chunk = new List<TextRun>();
            chunk.Add(first);
            int next = index + 1;
            while (next < runs.Count)
            {
                TextRun candidate = runs[next];
                if (candidate.X.HasValue || candidate.Y.HasValue ||
                    candidate.Style.TextAnchor != anchor)
                {
                    break;
                }
                chunk.Add(candidate);
                next++;
            }

            bool sameStyle = true;
            string mergedText = string.Empty;
            bool hasOffset = false;
            foreach (TextRun run in chunk)
            {
                if (!first.Style.SameTextStyle(run.Style))
                {
                    sameStyle = false;
                }
                mergedText += run.Text;
            }
            for (int runIndex = 1; runIndex < chunk.Count; runIndex++)
            {
                if (Math.Abs(chunk[runIndex].Dx) > 0.0001f || Math.Abs(chunk[runIndex].Dy) > 0.0001f)
                {
                    hasOffset = true;
                }
            }

            float total = 0;
            if (sameStyle)
            {
                total = MeasureTextRun(graphics, first.Style, mergedText);
            }
            else
            {
                foreach (TextRun run in chunk)
                {
                    total += MeasureTextRun(graphics, run.Style, run.Text);
                }
            }
            for (int runIndex = 1; runIndex < chunk.Count; runIndex++)
            {
                total += chunk[runIndex].Dx;
            }

            float offset = anchor == "middle" ? -total / 2 : anchor == "end" ? -total : 0;
            float x = startX + offset;
            float baseline = startY;
            if (sameStyle && !hasOffset)
            {
                DrawTextRun(graphics, first.Style, mergedText, x, baseline);
            }
            else
            {
                for (int runIndex = 0; runIndex < chunk.Count; runIndex++)
                {
                    TextRun run = chunk[runIndex];
                    if (runIndex > 0)
                    {
                        x += run.Dx;
                        baseline += run.Dy;
                    }
                    DrawTextRun(graphics, run.Style, run.Text, x, baseline);
                    x += MeasureTextRun(graphics, run.Style, run.Text);
                }
            }
            penX = startX + total;
            penY = baseline;
            index = next;
        }
    }

    private static void TrimTrailingSpace(List<TextRun> runs)
    {
        if (runs.Count == 0)
        {
            return;
        }
        TextRun last = runs[runs.Count - 1];
        if (!last.Style.PreserveSpace)
        {
            last.Text = last.Text.TrimEnd();
            if (last.Text.Length == 0)
            {
                runs.RemoveAt(runs.Count - 1);
            }
        }
    }

    private static void CollectTextRuns(
        XmlNode parent,
        SvgStyle style,
        List<TextRun> runs,
        float? inheritedX,
        float? inheritedY,
        float inheritedDx,
        float inheritedDy
    )
    {
        float? nextX = inheritedX;
        float? nextY = inheritedY;
        float nextDx = inheritedDx;
        float nextDy = inheritedDy;
        foreach (XmlNode node in parent.ChildNodes)
        {
            if (node.NodeType == XmlNodeType.Text || node.NodeType == XmlNodeType.CDATA ||
                node.NodeType == XmlNodeType.Whitespace || node.NodeType == XmlNodeType.SignificantWhitespace)
            {
                string text = NormalizeText(node.Value, style.PreserveSpace);
                // Discard collapsed whitespace before it can consume a parent tspan's position.
                if (!style.PreserveSpace &&
                    (runs.Count == 0 || runs[runs.Count - 1].Text.EndsWith(" ", StringComparison.Ordinal)))
                {
                    text = text.TrimStart();
                }
                if (text.Length == 0)
                {
                    continue;
                }
                runs.Add(new TextRun
                {
                    Text = text,
                    Style = style,
                    X = nextX,
                    Y = nextY,
                    Dx = nextDx,
                    Dy = nextDy,
                });
                nextX = null;
                nextY = null;
                nextDx = 0;
                nextDy = 0;
                continue;
            }
            XmlElement child = node as XmlElement;
            if (child == null || child.LocalName != "tspan")
            {
                continue;
            }
            SvgStyle runStyle = style.For(child);
            float value;
            float? x = nextX;
            float? y = nextY;
            float dx = nextDx;
            float dy = nextDy;
            if (TryAttribute(child, "x", out value)) x = value;
            if (TryAttribute(child, "y", out value)) y = value;
            if (TryAttribute(child, "dx", out value)) dx += value;
            if (TryAttribute(child, "dy", out value)) dy += value;

            int before = runs.Count;
            CollectTextRuns(child, runStyle, runs, x, y, dx, dy);
            if (runs.Count == before)
            {
                continue;
            }
            nextX = null;
            nextY = null;
            nextDx = 0;
            nextDy = 0;
        }
    }

    private static bool TryAttribute(XmlElement element, string name, out float value)
    {
        string text = element.GetAttribute(name);
        if (string.IsNullOrEmpty(text))
        {
            value = 0;
            return false;
        }
        value = ParseLength(text, 0);
        return true;
    }

    private static string NormalizeText(string value, bool preserve)
    {
        if (string.IsNullOrEmpty(value))
        {
            return string.Empty;
        }
        string text = value.Replace("\r\n", " ")
            .Replace('\r', ' ')
            .Replace('\n', ' ')
            .Replace('\t', ' ');
        return preserve ? text : Regex.Replace(text, @"\s+", " ");
    }

    private static float MeasureTextRun(Graphics graphics, SvgStyle style, string text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return 0;
        }
        using (FontFamily family = new FontFamily(
            string.IsNullOrEmpty(style.FontFamily) ? "Arial" : style.FontFamily
        ))
        using (Font font = new Font(family, style.FontSize, style.FontStyle, GraphicsUnit.Pixel))
        using (StringFormat format = (StringFormat)StringFormat.GenericTypographic.Clone())
        {
            format.FormatFlags |= StringFormatFlags.MeasureTrailingSpaces;
            return graphics.MeasureString(text, font, PointF.Empty, format).Width;
        }
    }

    private static void DrawTextRun(Graphics graphics, SvgStyle style, string text, float x, float baseline)
    {
        if (string.IsNullOrEmpty(text))
        {
            return;
        }
        using (FontFamily family = new FontFamily(
            string.IsNullOrEmpty(style.FontFamily) ? "Arial" : style.FontFamily
        ))
        using (Font font = new Font(family, style.FontSize, style.FontStyle, GraphicsUnit.Pixel))
        using (SolidBrush brush = new SolidBrush(style.Color(style.Fill, style.FillOpacity)))
        using (StringFormat format = (StringFormat)StringFormat.GenericTypographic.Clone())
        {
            format.FormatFlags |= StringFormatFlags.MeasureTrailingSpaces;
            // SVG places text on its baseline. GDI+ DrawString places the layout box
            // top-left, so shift by the font cell ascent. Trailing spaces are measured
            // separately; rendering them here would shift the visible glyphs.
            float ascent = font.FontFamily.GetCellAscent(font.Style) * font.Size /
                font.FontFamily.GetEmHeight(font.Style);
            graphics.DrawString(text, font, brush, x, baseline - ascent, format);
        }
    }

    private static GraphicsPath ParsePath(string data)
    {
        GraphicsPath path = new GraphicsPath(FillMode.Winding);
        if (string.IsNullOrWhiteSpace(data))
        {
            return path;
        }

        List<string> tokens = PathTokens(data);
        int index = 0;
        string command = null;
        PointF current = new PointF();
        PointF figureStart = new PointF();
        PointF cubicControl = new PointF();
        PointF quadraticControl = new PointF();
        string previousCommand = null;

        while (index < tokens.Count)
        {
            if (IsCommand(tokens[index]))
            {
                command = tokens[index];
                index++;
            }
            if (command == null)
            {
                throw new ArgumentException("SVG 路径缺少绘制命令");
            }

            bool relative = char.IsLower(command[0]);
            string upper = command.ToUpperInvariant();
            if (upper == "Z")
            {
                path.CloseFigure();
                current = figureStart;
                previousCommand = upper;
                command = null;
                continue;
            }

            switch (upper)
            {
                case "M":
                {
                    PointF next = Point(tokens, ref index, current, relative);
                    path.StartFigure();
                    current = next;
                    figureStart = next;
                    command = relative ? "l" : "L";
                    break;
                }
                case "L":
                {
                    PointF next = Point(tokens, ref index, current, relative);
                    path.AddLine(current, next);
                    current = next;
                    break;
                }
                case "H":
                {
                    float value = Number(tokens, ref index) + (relative ? current.X : 0);
                    PointF next = new PointF(value, current.Y);
                    path.AddLine(current, next);
                    current = next;
                    break;
                }
                case "V":
                {
                    float value = Number(tokens, ref index) + (relative ? current.Y : 0);
                    PointF next = new PointF(current.X, value);
                    path.AddLine(current, next);
                    current = next;
                    break;
                }
                case "C":
                {
                    PointF control1 = Point(tokens, ref index, current, relative);
                    PointF control2 = Point(tokens, ref index, current, relative);
                    PointF next = Point(tokens, ref index, current, relative);
                    path.AddBezier(current, control1, control2, next);
                    cubicControl = control2;
                    current = next;
                    break;
                }
                case "S":
                {
                    PointF control1 = previousCommand == "C" || previousCommand == "S"
                        ? Reflect(cubicControl, current)
                        : current;
                    PointF control2 = Point(tokens, ref index, current, relative);
                    PointF next = Point(tokens, ref index, current, relative);
                    path.AddBezier(current, control1, control2, next);
                    cubicControl = control2;
                    current = next;
                    break;
                }
                case "Q":
                {
                    PointF control = Point(tokens, ref index, current, relative);
                    PointF next = Point(tokens, ref index, current, relative);
                    AddQuadratic(path, current, control, next);
                    quadraticControl = control;
                    current = next;
                    break;
                }
                case "T":
                {
                    PointF control = previousCommand == "Q" || previousCommand == "T"
                        ? Reflect(quadraticControl, current)
                        : current;
                    PointF next = Point(tokens, ref index, current, relative);
                    AddQuadratic(path, current, control, next);
                    quadraticControl = control;
                    current = next;
                    break;
                }
                default:
                    path.Dispose();
                    throw new ArgumentException("暂不支持 SVG 路径命令：" + command);
            }
            previousCommand = upper;
        }
        return path;
    }

    private static void AddQuadratic(GraphicsPath path, PointF start, PointF control, PointF end)
    {
        PointF control1 = new PointF(
            start.X + (control.X - start.X) * 2 / 3,
            start.Y + (control.Y - start.Y) * 2 / 3
        );
        PointF control2 = new PointF(
            end.X + (control.X - end.X) * 2 / 3,
            end.Y + (control.Y - end.Y) * 2 / 3
        );
        path.AddBezier(start, control1, control2, end);
    }

    private static PointF Reflect(PointF control, PointF current)
    {
        return new PointF(current.X * 2 - control.X, current.Y * 2 - control.Y);
    }

    private static PointF Point(List<string> tokens, ref int index, PointF current, bool relative)
    {
        float x = Number(tokens, ref index);
        float y = Number(tokens, ref index);
        return relative ? new PointF(current.X + x, current.Y + y) : new PointF(x, y);
    }

    private static float Number(List<string> tokens, ref int index)
    {
        if (index >= tokens.Count || IsCommand(tokens[index]))
        {
            throw new ArgumentException("SVG 路径坐标不完整");
        }
        return Parse(tokens[index++]);
    }

    private static List<string> PathTokens(string data)
    {
        List<string> tokens = new List<string>();
        foreach (Match match in Regex.Matches(data, @"[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?"))
        {
            tokens.Add(match.Value);
        }
        return tokens;
    }

    private static bool IsCommand(string token)
    {
        return token.Length == 1 && char.IsLetter(token[0]);
    }

    private static Matrix ParseTransform(string value)
    {
        Matrix result = new Matrix();
        if (string.IsNullOrWhiteSpace(value))
        {
            return result;
        }
        // An SVG list is equivalent to nested groups, with the first transform
        // outermost. GDI+ uses row vectors, so prepend each inner transform.
        foreach (Match match in TransformPattern.Matches(value))
        {
            string[] values = Numbers(match.Groups[2].Value);
            string name = match.Groups[1].Value;
            if (name == "matrix" && values.Length == 6)
            {
                using (Matrix matrix = new Matrix(
                    Parse(values[0]), Parse(values[1]), Parse(values[2]),
                    Parse(values[3]), Parse(values[4]), Parse(values[5])
                ))
                {
                    result.Multiply(matrix, MatrixOrder.Prepend);
                }
            }
            else if (name == "translate" && values.Length >= 1)
            {
                result.Translate(Parse(values[0]), values.Length > 1 ? Parse(values[1]) : 0, MatrixOrder.Prepend);
            }
            else if (name == "scale" && values.Length >= 1)
            {
                result.Scale(Parse(values[0]), values.Length > 1 ? Parse(values[1]) : Parse(values[0]), MatrixOrder.Prepend);
            }
            else if (name == "rotate" && (values.Length == 1 || values.Length == 3))
            {
                if (values.Length == 3)
                {
                    result.Translate(Parse(values[1]), Parse(values[2]), MatrixOrder.Prepend);
                }
                result.Rotate(Parse(values[0]), MatrixOrder.Prepend);
                if (values.Length == 3)
                {
                    result.Translate(-Parse(values[1]), -Parse(values[2]), MatrixOrder.Prepend);
                }
            }
            else if (name == "skewX" && values.Length == 1)
            {
                result.Shear((float)Math.Tan(Parse(values[0]) * Math.PI / 180), 0, MatrixOrder.Prepend);
            }
            else if (name == "skewY" && values.Length == 1)
            {
                result.Shear(0, (float)Math.Tan(Parse(values[0]) * Math.PI / 180), MatrixOrder.Prepend);
            }
            else
            {
                result.Dispose();
                throw new ArgumentException("无法解析 SVG transform：" + match.Value);
            }
        }
        return result;
    }

    private static float Attribute(XmlElement element, string name, float fallback)
    {
        string value = element.GetAttribute(name);
        return string.IsNullOrEmpty(value) ? fallback : ParseLength(value, fallback);
    }

    private static float ParseLength(string value, float fallback)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return fallback;
        }
        Match match = NumberPattern.Match(value);
        return match.Success ? Parse(match.Value) : fallback;
    }

    private static float Parse(string value)
    {
        return float.Parse(value, NumberStyles.Float, CultureInfo.InvariantCulture);
    }

    private static string[] Numbers(string value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return new string[0];
        }
        MatchCollection matches = NumberPattern.Matches(value);
        string[] result = new string[matches.Count];
        for (int index = 0; index < matches.Count; index++)
        {
            result[index] = matches[index].Value;
        }
        return result;
    }

    private sealed class SvgStyle
    {
        private readonly Dictionary<string, XmlElement> definitions;

        internal SvgStyle(Dictionary<string, XmlElement> definitions)
        {
            this.definitions = definitions;
        }

        // Chromium serializes Raphael's inline font as a CSS shorthand, even when
        // the element still has an older font-size attribute. Only the style
        // declaration is authoritative; Raphael also leaves a stale font="..." attribute.
        private static readonly Regex InlineFont = new Regex(
            @"^(?:(?:normal|(?<style>italic|oblique)|(?<weight>bold|[1-9]00))\s+)*" +
            @"(?<size>(?:\d+(?:\.\d+)?|\.\d+)px)(?:\s*/\s*\S+)?\s+(?<family>.+?)(?:\s*!important)?$",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant
        );

        private static void ExpandInlineFont(Dictionary<string, string> values, string value)
        {
            Match font = InlineFont.Match(value);
            if (!font.Success) return;
            values["font-size"] = font.Groups["size"].Value;
            values["font-family"] = font.Groups["family"].Value;
            // A shorthand resets omitted properties, including inherited bold and italic.
            values["font-weight"] = font.Groups["weight"].Success ? font.Groups["weight"].Value : "normal";
            values["font-style"] = font.Groups["style"].Success ? font.Groups["style"].Value : "normal";
        }

        internal string Fill = "black";
        internal string Stroke = "none";
        internal float FillOpacity = 1;
        internal float StrokeOpacity = 1;
        internal float Opacity = 1;
        internal float StrokeWidth = 1;
        internal string LineCap = "butt";
        internal string LineJoin = "miter";
        internal float MiterLimit = 10;
        internal float[] DashArray;
        internal string FontFamily = "Arial";
        internal float FontSize = 16;
        internal FontStyle FontStyle = FontStyle.Regular;
        internal string TextAnchor = "start";
        internal bool PreserveSpace;

        internal SvgStyle For(XmlElement element)
        {
            SvgStyle result = (SvgStyle)MemberwiseClone();
            Dictionary<string, string> values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            string[] properties = {
                "fill", "stroke", "fill-opacity", "stroke-opacity", "opacity",
                "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit",
                "stroke-dasharray", "font-family", "font-size", "font-weight", "font-style",
                "text-anchor"
            };
            foreach (string property in properties)
            {
                if (element.HasAttribute(property))
                {
                    values[property] = element.GetAttribute(property);
                }
            }
            string inline = element.GetAttribute("style");
            if (!string.IsNullOrEmpty(inline))
            {
                foreach (string declaration in inline.Split(';'))
                {
                    string[] parts = declaration.Split(new[] { ':' }, 2);
                    if (parts.Length == 2)
                    {
                        string name = parts[0].Trim();
                        string value = parts[1].Trim();
                        if (name.Equals("font", StringComparison.OrdinalIgnoreCase))
                        {
                            ExpandInlineFont(values, value);
                        }
                        else
                        {
                            values[name] = value;
                        }
                    }
                }
            }

            if (values.ContainsKey("fill")) result.Fill = values["fill"];
            if (values.ContainsKey("stroke")) result.Stroke = values["stroke"];
            if (values.ContainsKey("fill-opacity")) result.FillOpacity = Percent(values["fill-opacity"]);
            if (values.ContainsKey("stroke-opacity")) result.StrokeOpacity = Percent(values["stroke-opacity"]);
            if (values.ContainsKey("opacity")) result.Opacity *= Percent(values["opacity"]);
            if (values.ContainsKey("stroke-width")) result.StrokeWidth = ParseLength(values["stroke-width"], 1);
            if (values.ContainsKey("stroke-linecap")) result.LineCap = values["stroke-linecap"];
            if (values.ContainsKey("stroke-linejoin")) result.LineJoin = values["stroke-linejoin"];
            if (values.ContainsKey("stroke-miterlimit")) result.MiterLimit = Parse(values["stroke-miterlimit"]);
            if (values.ContainsKey("font-family")) result.FontFamily = values["font-family"].Split(',')[0].Trim(' ', '\'', '"');
            if (values.ContainsKey("font-size")) result.FontSize = ParseLength(values["font-size"], 16);
            string weight;
            if (values.TryGetValue("font-weight", out weight))
            {
                int numeric;
                bool isNumeric = int.TryParse(weight, out numeric);
                if (weight.Equals("bold", StringComparison.OrdinalIgnoreCase) || (isNumeric && numeric >= 600))
                    result.FontStyle |= FontStyle.Bold;
                else if (weight.Equals("normal", StringComparison.OrdinalIgnoreCase) || isNumeric)
                    result.FontStyle &= ~FontStyle.Bold;
            }
            string slant;
            if (values.TryGetValue("font-style", out slant))
            {
                if (slant.Equals("italic", StringComparison.OrdinalIgnoreCase) ||
                    slant.Equals("oblique", StringComparison.OrdinalIgnoreCase))
                    result.FontStyle |= FontStyle.Italic;
                else if (slant.Equals("normal", StringComparison.OrdinalIgnoreCase))
                    result.FontStyle &= ~FontStyle.Italic;
            }
            if (values.ContainsKey("text-anchor")) result.TextAnchor = values["text-anchor"];
            string xmlSpace = element.GetAttribute(
                "space", "http://www.w3.org/XML/1998/namespace"
            );
            if (xmlSpace == "preserve") result.PreserveSpace = true;
            else if (xmlSpace == "default") result.PreserveSpace = false;
            if (values.ContainsKey("stroke-dasharray"))
            {
                string[] dashValues = Numbers(values["stroke-dasharray"]);
                result.DashArray = new float[dashValues.Length];
                for (int index = 0; index < dashValues.Length; index++)
                {
                    result.DashArray[index] = Parse(dashValues[index]);
                }
            }
            return result;
        }

        internal bool IsNone(string color)
        {
            return string.IsNullOrEmpty(color) || color == "none" || color == "transparent";
        }

        internal bool SameTextStyle(SvgStyle other)
        {
            return other != null &&
                FontFamily == other.FontFamily &&
                FontSize == other.FontSize &&
                FontStyle == other.FontStyle &&
                Fill == other.Fill &&
                FillOpacity == other.FillOpacity &&
                Opacity == other.Opacity &&
                TextAnchor == other.TextAnchor;
        }

        // The EMF renderer uses solid brushes. Respect the explicit SVG fallback
        // first. For older assets choose the visible gradient stop nearest 50%.
        private string ResolveSolidPaint(string paint, ref float opacity)
        {
            int end = paint.IndexOf(')');
            if (end < 4) return "none";
            string fallback = paint.Substring(end + 1).Trim();
            if (fallback.Length > 0) return fallback;

            string reference = paint.Substring(4, end - 4).Trim(' ', '\'', '"');
            XmlElement gradient;
            if (!reference.StartsWith("#", StringComparison.Ordinal) ||
                !definitions.TryGetValue(reference.Substring(1), out gradient) ||
                (gradient.LocalName != "linearGradient" && gradient.LocalName != "radialGradient"))
            {
                return "none";
            }

            string selected = "none";
            float distance = float.MaxValue;
            float selectedOpacity = 1;
            foreach (XmlNode node in gradient.ChildNodes)
            {
                XmlElement stop = node as XmlElement;
                if (stop == null || stop.LocalName != "stop") continue;
                string color = stop.GetAttribute("stop-color");
                float alpha = Percent(stop.GetAttribute("stop-opacity"));
                foreach (string declaration in stop.GetAttribute("style").Split(';'))
                {
                    string[] parts = declaration.Split(new[] { ':' }, 2);
                    if (parts.Length != 2) continue;
                    string name = parts[0].Trim();
                    if (name == "stop-color") color = parts[1].Trim();
                    if (name == "stop-opacity") alpha = Percent(parts[1]);
                }
                if (IsNone(color) || alpha <= 0) continue;
                float delta = Math.Abs(Percent(stop.GetAttribute("offset")) - 0.5f);
                if (delta < distance)
                {
                    selected = color;
                    selectedOpacity = alpha;
                    distance = delta;
                }
            }
            opacity *= selectedOpacity;
            return selected;
        }

        internal Color Color(string value, float opacity)
        {
            string color = value.Trim();
            if (color.StartsWith("url(", StringComparison.OrdinalIgnoreCase))
            {
                color = ResolveSolidPaint(color, ref opacity);
                if (IsNone(color)) return System.Drawing.Color.Transparent;
            }
            int red;
            int green;
            int blue;
            if (color.StartsWith("rgb", StringComparison.OrdinalIgnoreCase))
            {
                string[] values = Numbers(color);
                bool percentages = color.Contains("%");
                red = Channel(values.Length > 0 ? Parse(values[0]) : 0, percentages);
                green = Channel(values.Length > 1 ? Parse(values[1]) : 0, percentages);
                blue = Channel(values.Length > 2 ? Parse(values[2]) : 0, percentages);
                if (values.Length > 3)
                {
                    opacity *= color.StartsWith("rgba", StringComparison.OrdinalIgnoreCase) ? Parse(values[3]) : 1;
                }
            }
            else
            {
                System.Drawing.Color named = color.StartsWith("#", StringComparison.Ordinal)
                    ? ColorTranslator.FromHtml(color)
                    : System.Drawing.Color.FromName(color);
                if (!named.IsKnownColor && !named.IsNamedColor && !color.StartsWith("#", StringComparison.Ordinal))
                {
                    throw new ArgumentException("无法识别 SVG 颜色：" + color);
                }
                red = named.R;
                green = named.G;
                blue = named.B;
            }
            int alpha = Math.Max(0, Math.Min(255, (int)Math.Round(Opacity * opacity * 255)));
            return System.Drawing.Color.FromArgb(alpha, red, green, blue);
        }

        internal Pen CreatePen()
        {
            Pen pen = new Pen(Color(Stroke, StrokeOpacity), StrokeWidth);
            pen.LineJoin = LineJoin == "round" ? System.Drawing.Drawing2D.LineJoin.Round :
                LineJoin == "bevel" ? System.Drawing.Drawing2D.LineJoin.Bevel : System.Drawing.Drawing2D.LineJoin.Miter;
            pen.StartCap = LineCap == "round" ? System.Drawing.Drawing2D.LineCap.Round :
                LineCap == "square" ? System.Drawing.Drawing2D.LineCap.Square : System.Drawing.Drawing2D.LineCap.Flat;
            pen.EndCap = pen.StartCap;
            pen.MiterLimit = MiterLimit;
            if (DashArray != null && DashArray.Length > 0)
            {
                pen.DashPattern = DashArray;
            }
            return pen;
        }

        private static int Channel(float value, bool percentage)
        {
            float scaled = percentage ? value * 2.55f : value;
            return Math.Max(0, Math.Min(255, (int)Math.Round(scaled)));
        }

        private static float Percent(string value)
        {
            float number = ParseLength(value, 1);
            return value.Contains("%") ? number / 100 : number;
        }
    }
}
