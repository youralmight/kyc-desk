"""ICAO 9303 TD3-style SPECIMEN passport data page for the fictional state UTOPIA (UTO), the state ICAO
uses for specimen documents. Photo cropped from the existing DEMO card; data are the demo account's.

Usage: python make_specimen.py demo-id-zhang-yi.png specimen-passport-zhang-yi.png [expiry YYMMDD]  (needs Pillow)
"""
import math
import sys

from PIL import Image, ImageDraw, ImageFont

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
W, H = 1250, 880


def check_digit(s: str) -> str:
    """ICAO 9303 check digit: weights 7, 3, 1; '<' = 0, A = 10 … Z = 35."""
    total = 0
    for i, ch in enumerate(s):
        v = 0 if ch == "<" else int(ch) if ch.isdigit() else ord(ch) - 55
        total += v * (7, 3, 1)[i % 3]
    return str(total % 10)


def mrz(surname, given, number, nationality, dob, sex, expiry):
    line1 = f"P<UTO{surname}<<{given}".ljust(44, "<")
    personal = "<" * 14
    parts = [number + check_digit(number), dob + check_digit(dob), expiry + check_digit(expiry), personal + check_digit(personal)]
    composite = check_digit(parts[0] + parts[1] + parts[2] + parts[3])
    line2 = parts[0] + nationality + parts[1] + sex + parts[2] + parts[3] + composite
    assert len(line1) == 44 and len(line2) == 44, (line1, line2)
    return line1, line2


def guilloche(draw):
    for k in range(26):
        pts = []
        for x in range(0, W + 10, 6):
            y = 120 + k * 26 + 18 * math.sin(x / 55 + k * 0.7) + 9 * math.sin(x / 17 + k)
            pts.append((x, y))
        draw.line(pts, fill=(196, 214, 222), width=1)
    for k in range(14):
        cx, cy, r = 980, 420, 40 + k * 16
        draw.ellipse((cx - r, cy - r * 0.7, cx + r, cy + r * 0.7), outline=(205, 220, 214), width=1)


def main(card_path, out_path, expiry="311204"):
    surname, given, number, dob, sex = "ZHANG", "YI", "DEMO12345", "900101", "M"
    months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]
    human = lambda d: f"{d[4:6]} {months[int(d[2:4]) - 1]} {'19' if int(d[:2]) > 50 else '20'}{d[:2]}"
    issue = f"{int(expiry[:2]) - 10:02d}{expiry[2:]}"

    page = Image.new("RGB", (W, H), (236, 242, 238))
    d = ImageDraw.Draw(page)
    guilloche(d)
    f = lambda size, path=FONT: ImageFont.truetype(path, size)

    # Header
    d.rectangle((0, 0, W, 96), fill=(28, 64, 96))
    d.text((40, 22), "UTOPIA", font=f(44, BOLD), fill="white")
    d.text((W // 2, 28), "PASSPORT / PASSEPORT", font=f(32, BOLD), fill="white", anchor="ma")
    d.text((W - 40, 30), "SPECIMEN", font=f(30, BOLD), fill=(255, 210, 120), anchor="ra")

    # Photo, with a small ghost image
    photo = Image.open(card_path).convert("RGB").crop((43, 133, 298, 468)).resize((300, 394))
    page.paste(photo, (44, 130))
    d.rectangle((44, 130, 344, 524), outline=(90, 100, 110), width=2)
    ghost = photo.convert("L").resize((96, 126)).point(lambda v: 150 + v * 0.4)
    page.paste(Image.merge("RGB", (ghost, ghost, ghost)), (1130, 205))

    # Fields
    def field(x, y, label, value, size=30):
        d.text((x, y), label, font=f(17), fill=(80, 92, 104))
        d.text((x, y + 22), value, font=f(size, BOLD), fill=(20, 26, 34))

    x1, x2, x3 = 380, 640, 900
    field(x1, 120, "Type / Type", "P")
    field(x2, 120, "Code of issuing State / Code", "UTO")
    field(x3, 120, "Passport No. / N° du passeport", number)
    field(x1, 196, "Surname / Nom", surname, 36)
    field(x1, 274, "Given names / Prénoms", given, 36)
    field(x1, 352, "Nationality / Nationalité", "UTOPIAN")
    field(x1, 424, "Date of birth / Date de naissance", human(dob))
    field(x3, 424, "Sex / Sexe", sex)
    field(x1, 496, "Place of birth / Lieu de naissance", "UTOPIA CITY")
    field(x1, 568, "Date of issue / Date de délivrance", human(issue))
    field(x3, 568, "Date of expiry / Date d'expiration", human(expiry))
    field(x1, 640, "Authority / Autorité", "SPECIMEN PASSPORT OFFICE", 24)
    d.text((44, 545), "Holder's signature", font=f(15), fill=(80, 92, 104))
    d.text((60, 572), "Zhang Yi", font=f(34, "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"), fill=(30, 40, 90))

    # SPECIMEN watermark
    mark = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    md = ImageDraw.Draw(mark)
    md.text((W // 2, H // 2 - 40), "SPECIMEN", font=f(150, BOLD), fill=(200, 40, 50, 70), anchor="mm")
    mark = mark.rotate(18, center=(W // 2, H // 2 - 40))
    page = Image.alpha_composite(page.convert("RGBA"), mark).convert("RGB")
    d = ImageDraw.Draw(page)

    # Machine readable zone
    d.rectangle((0, 712, W, H), fill=(246, 248, 246))
    l1, l2 = mrz(surname, given, number, "UTO", dob, sex, expiry)
    d.text((40, 735), l1, font=f(44, MONO), fill=(20, 20, 20))
    d.text((40, 800), l2, font=f(44, MONO), fill=(20, 20, 20))
    page.save(out_path)
    print(out_path, l1, l2, sep="\n")


if __name__ == "__main__":
    main(*sys.argv[1:])
