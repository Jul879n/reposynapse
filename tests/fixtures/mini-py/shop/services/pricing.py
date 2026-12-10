def apply(items, fn):
    return [fn(i) for i in items]


def base_price(item):
    return len(item.name) * 100


def total(items):
    def discount(p):
        return p * 0.9

    return sum(apply(items, lambda i: discount(base_price(i))))
