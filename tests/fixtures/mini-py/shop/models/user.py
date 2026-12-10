from shop.models.base import Model


class User(Model):
    table = "user"

    def display(self):
        return self.key().upper()


class Admin(User):
    def display(self):
        return "admin:" + super().display()
