import app.util as pu
import util
import util as u
from app import models
from app.models import Account


def open_account(owner):
    return Account.create(owner)


def clean(text):
    return util.slugify(text)


def bound(value):
    return u.clamp(value, 0, 10)


def long_alias(text):
    return pu.slugify(text)


def ambiguous(x):
    return Dup.run(x)


def unimported_class(entry):
    return Ledger.record(entry)


def missing_member(text):
    return util.missing(text)


def instance_call(acct):
    return acct.deposit(5)


def via_module_attr():
    return models.Account.create("x")


def repeated(text):
    util.slugify(text)
    return util.slugify(text.strip())
