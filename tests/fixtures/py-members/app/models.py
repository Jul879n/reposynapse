class Account:
    def deposit(self, amount):
        return amount

    @staticmethod
    def create(owner):
        return Account()


class Ledger:
    def record(self, entry):
        return entry

    def total(self):
        return 0
