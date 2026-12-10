class Model:
    table = ""

    def __init__(self, id):
        self.id = id

    def key(self):
        return f"{self.table}:{self.id}"

    def save(self):
        return self.key()
