"""Extract datasheet figures without altering the PDF or any EDA document."""
import argparse
import json
import math
from pathlib import Path


def page_numbers(spec, count):
    selected = set()
    for part in spec.split(','):
        first, sep, last = part.strip().partition('-')
        a, b = int(first), int(last if sep else first)
        if not 1 <= a <= b <= count:
            raise ValueError(f'页码范围无效：{part}，文档共 {count} 页')
        selected.update(range(a, b + 1))
    return sorted(selected)


def images(path, pages, render, scale):
    if render:
        import pypdfium2 as pdfium
        doc = pdfium.PdfDocument(str(path))
        try:
            for n in page_numbers(pages, len(doc)):
                page = doc[n-1]
                try:
                    bitmap = page.render(scale=scale)
                    try:
                        yield n, 'page', bitmap.to_pil().copy()
                    finally:
                        bitmap.close()
                finally:
                    page.close()
        finally:
            doc.close()
    else:
        from pypdf import PdfReader
        with path.open('rb') as stream:
            doc = PdfReader(stream)
            for n in page_numbers(pages, len(doc.pages)):
                found = False
                for i, img in enumerate(doc.pages[n-1].images, 1):
                    if img.image is not None:
                        found = True
                        yield n, f'img{i:02}', img.image.copy()
                if not found:
                    print(f'第 {n} 页无位图，请使用 --render 核对整页。')


def main():
    parser = argparse.ArgumentParser(description='提取手册位图（pypdf、Pillow）；--render 改用 pypdfium2、Pillow 渲染整页。只读本地 PDF。',
        epilog='标点 JSON 示例：{"p013-img01":[[120,80,"A"]]}。原图左上角为原点，像素 x 向右、y 向下；标签用短 ASCII。每次指定新目录。')
    parser.add_argument('pdf', type=Path)
    parser.add_argument('--pages', required=True, help='1 起算，例如 2,5-7')
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--mark', type=Path, help='人工读图点位 JSON；不推算电气参数')
    parser.add_argument('--render', action='store_true')
    parser.add_argument('--scale', type=float, default=2, help='整页渲染倍率，默认 2')
    args = parser.parse_args()
    if not math.isfinite(args.scale) or not 0 < args.scale <= 6:
        parser.error('倍率应大于 0 且不超过 6')
    if args.out.exists():
        parser.error('目标目录已存在，拒绝覆盖')
    try:
        from PIL import ImageDraw
        marks = json.loads(args.mark.read_text(encoding='utf-8-sig')) if args.mark else {}
        if not isinstance(marks, dict):
            raise ValueError('标记文件须为 JSON 对象')
        records = []
        for page, kind, image in images(args.pdf, args.pages, args.render, args.scale):
            if not records:
                args.out.mkdir(parents=True, exist_ok=False)
            key = f'p{page:03}-{kind}'
            name = key + '.png'
            raw = image.convert('RGBA')
            raw.save(args.out / name)
            points = marks.pop(key, [])
            if points:
                draw = ImageDraw.Draw(raw)
                for x, y, label in points:
                    if not (0 <= x < raw.width and 0 <= y < raw.height and isinstance(label, str) and label.isascii()):
                        raise ValueError(f'{key} 标记超出原图或标签非 ASCII')
                    draw.ellipse((x-5,y-5,x+5,y+5),outline='#c02020',width=2)
                    draw.text((x+7,y-7),label,fill='#c02020')
                raw.save(args.out / (key+'-marked.png'))
            records.append(dict(page=page,file=name,size=raw.size,marks=points))
            print(name, raw.size)
        if marks:
            raise ValueError('未找到标记目标：'+', '.join(marks))
        if not records:
            raise ValueError('未提取到图片，请检查页码或改用整页渲染')
        report = dict(pdf=args.pdf.name, pages=args.pages, render=args.render,
                      scale=args.scale if args.render else None, images=records)
        (args.out/'index.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
    except ImportError as exc:
        parser.error(f'缺少可选依赖：{exc}。未自动安装，请使用已有 PDF 阅读器或经同意安装。')
    except (ValueError, TypeError, OSError) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
