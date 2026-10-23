"""Render Word and product PDFs from the manuscript export acceptance run."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

import pypdfium2 as pdfium
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfReader


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def normalized(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def contains_marker(text: str, marker: str) -> bool:
    # PDF extraction inserts whitespace where a long test identifier wraps.
    # Match every original character while ignoring only that layout whitespace.
    if re.fullmatch(r"[A-Z0-9_]+", marker):
        return marker in re.sub(r"\s+", "", text)
    return normalized(marker) in normalized(text)


def rasterize(label: str, pdf_path: Path, output_dir: Path, markers: list[str], forbidden: list[str]) -> dict:
    if not pdf_path.is_file() or pdf_path.stat().st_size == 0:
        raise ValueError(f"PDF is missing or empty: {pdf_path}")
    reader = PdfReader(str(pdf_path), strict=True)
    if reader.is_encrypted:
        raise ValueError(f"PDF is encrypted: {pdf_path}")
    page_texts = [normalized(page.extract_text() or "") for page in reader.pages]
    if not page_texts:
        raise ValueError(f"PDF has no pages: {pdf_path}")
    joined = " ".join(page_texts)
    missing = [marker for marker in markers if not contains_marker(joined, marker)]
    if missing:
        raise ValueError(f"{label} PDF is missing required extracted text markers: {missing}")
    leaked = [marker for marker in forbidden if contains_marker(joined, marker)]
    if leaked:
        raise ValueError(f"{label} PDF contains forbidden unsaved content: {leaked}")
    marker_pages = {
        marker: [index + 1 for index, page_text in enumerate(page_texts) if contains_marker(page_text, marker)]
        for marker in markers
    }

    label_dir = output_dir / label
    label_dir.mkdir(parents=True, exist_ok=False)
    rendered_pages: list[Path] = []
    dimensions: list[tuple[float, float]] = []
    page_report = []
    document = pdfium.PdfDocument(str(pdf_path))
    if len(document) != len(reader.pages):
        raise ValueError(f"PDF render page count differs from parsed page count: {label}")
    try:
        for index, page in enumerate(document):
            size = page.get_size()
            dimensions.append((float(size[0]), float(size[1])))
            bitmap = page.render(scale=1.5)
            image = bitmap.to_pil()
            target = label_dir / f"page-{index + 1:03d}.png"
            image.save(target, format="PNG", optimize=True)
            rendered_pages.append(target)
            page_report.append(
                {
                    "page": index + 1,
                    "widthPoints": round(float(size[0]), 2),
                    "heightPoints": round(float(size[1]), 2),
                    "widthPixels": image.width,
                    "heightPixels": image.height,
                    "extractedTextCharacters": len(page_texts[index]),
                }
            )
            page.close()
    finally:
        document.close()

    # Compact all-page contact sheets give the reviewer a visual pass over every
    # page while preserving full-sized PNGs for close inspection.
    thumbs = []
    for path in rendered_pages:
        with Image.open(path) as source:
            thumb = source.convert("RGB")
            thumb.thumbnail((420, 594), Image.Resampling.LANCZOS)
            thumbs.append((path.name, thumb.copy()))
    columns = 2
    cell_width, cell_height = 440, 630
    rows = (len(thumbs) + columns - 1) // columns
    sheet = Image.new("RGB", (columns * cell_width, rows * cell_height), "#e9e9e9")
    draw = ImageDraw.Draw(sheet)
    for index, (name, thumb) in enumerate(thumbs):
        x = (index % columns) * cell_width + (cell_width - thumb.width) // 2
        y = (index // columns) * cell_height + 24
        sheet.paste(thumb, (x, y))
        draw.text(((index % columns) * cell_width + 10, (index // columns) * cell_height + 5), name, fill="#111111")
    contact_sheet = label_dir / "all-pages-contact-sheet.png"
    sheet.save(contact_sheet, format="PNG", optimize=True)

    a4_points = (595.28, 841.89)
    a4_pages = [
        page
        for page in page_report
        if abs(page["widthPoints"] - a4_points[0]) < 8 and abs(page["heightPoints"] - a4_points[1]) < 8
    ]
    if len(a4_pages) != len(page_report):
        raise ValueError(f"Not every {label} page is A4 portrait: {page_report}")
    return {
        "label": label,
        "path": str(pdf_path.resolve()),
        "bytes": pdf_path.stat().st_size,
        "sha256": sha256(pdf_path),
        "pageCount": len(page_report),
        "pages": page_report,
        "a4PortraitPages": len(a4_pages),
        "textSha256": hashlib.sha256(joined.encode("utf-8")).hexdigest(),
        "markers": {marker: contains_marker(joined, marker) for marker in markers},
        "markerPages": marker_pages,
        "contactSheet": str(contact_sheet.resolve()),
        "pageImages": [str(path.resolve()) for path in rendered_pages],
    }


def main() -> int:
    # The desktop driver decodes child output as UTF-8 on every Windows locale.
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--pdf", action="append", required=True, help="label=absolute-pdf-path (repeatable)")
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--marker", action="append", default=[])
    parser.add_argument("--forbidden", action="append", default=[])
    args = parser.parse_args()
    output_dir = Path(args.output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    reports = []
    for specification in args.pdf:
        label, separator, raw_path = specification.partition("=")
        if not separator or not label or not raw_path:
            raise ValueError(f"Invalid --pdf value: {specification}")
        if not re.fullmatch(r"[A-Za-z0-9_-]+", label):
            raise ValueError(f"PDF label must contain only letters, digits, underscore, or hyphen: {label}")
        reports.append(rasterize(label, Path(raw_path).resolve(), output_dir, args.marker, args.forbidden))
    summary = {"status": "complete", "pdfs": reports, "markers": args.marker, "forbidden": args.forbidden}
    report_path = output_dir / "pdf-render-report.json"
    report_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:  # Make failures visible to the calling test runner.
        print(f"PDF verification failed: {error}", file=sys.stderr)
        raise
