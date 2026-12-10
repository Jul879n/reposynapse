from .base import Model
from shop.utils.text import slugify


class Product(Model):
    table = "product"

    def __init__(self, id, name):
        super().__init__(id)
        self.name = name

    def slug(self):
        return slugify(self.name)
