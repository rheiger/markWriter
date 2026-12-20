## explicit-sed

```sed
s/example/replacement/g
```

## explicit-rpm

```rpmspec
Name: sample
Version: 1
Release: 1
# offline
%description
Package %{name}
%build
echo "$HOME"
```

## unrelated-spec

```spec
Name: unrelated
Version: 1
%description
```
