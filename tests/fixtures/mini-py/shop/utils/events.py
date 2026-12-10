_handlers = []


def on(fn):
    _handlers.append(fn)
    return fn


def emit(evt):
    for h in _handlers:
        h(evt)
