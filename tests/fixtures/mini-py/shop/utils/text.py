def slugify(s):
    return s.strip().lower().replace(" ", "-")


def title(s):
    def cap(w):
        return w[:1].upper() + w[1:]

    return " ".join(cap(w) for w in s.split())
