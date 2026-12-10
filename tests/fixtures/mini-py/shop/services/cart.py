from ..models.product import Product
from ..utils import emit, on
from . import pricing


class Cart:
    def __init__(self):
        self.items = []

    def add(self, product: Product):
        self.items.append(product)
        emit("added")

    def total(self):
        return pricing.total(self.items)


@on
def log_event(evt):
    print(evt)
