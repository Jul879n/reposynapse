import os
from shop.services.cart import Cart
from shop.models.user import User, Admin
from shop.services.pricing import apply, base_price


class Checkout:
    def __init__(self, user: User):
        self.user = user
        self.cart = Cart()

    def run(self):
        prices = apply(self.cart.items, base_price)
        return self.user.display(), prices, os.getcwd()


class AdminCheckout(Checkout):
    def __init__(self):
        super().__init__(Admin(1))
