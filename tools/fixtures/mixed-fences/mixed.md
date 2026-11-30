# Mixed code fences

Synthetic release fixture. Keep this café line’s two final spaces.  
Next line: Δοκιμή 🧪 and an [active export link](https://example.com/).

## positive-python

```
def greet(name):
    print("hello", name)
    return None
```

## positive-xml

```
<?xml version="1.0"?>
<catalog xmlns="urn:markwriter:test">
  <entry key="café">Δοκιμή</entry>
  <!-- end of fixture entry -->
</catalog>
```

## short-assignment

```
x = 1
```

## prose

```
Ordinary words in a short note.
The next step is to read the example.
```

## late-dockerfile

```
FROM alpine:3.22
RUN apk add --no-cache ca-certificates
WORKDIR /app
COPY . /app
CMD ["/bin/sh"]
```

## related-c-family

```
int value = 42;
return value;
```

## explicit-javascript

```javascript
const greet = (name) => console.log("hello", name);
```

## alias-python

```py title="no guess"
def alias_example():
    print("café 🧪")
    return None
```

## explicit-plain

```text
def display_only():
    print("leave plain")
    return None
```

## unknown-label

```unbundled-language
def display_only():
    print("leave plain")
    return None
```

## specialized-mermaid

```mermaid
flowchart LR
  A[Fixture] --> B[Rendered]
```

## indented-python

    def indent_example(name):
        print("hello", name)
        return None

Final line has no terminal newline.