from shop.models.product import Product
from shop.services.checkout import AdminCheckout


def build():
    c = AdminCheckout()
    c.cart.add(Product(1, "Red Shoe"))
    return c


if __name__ == "__main__":
    build().run()
