def slugify(text):
    return text.lower()


def clamp(value, lo, hi):
    return max(lo, min(hi, value))


def only_here():
    return 1
