# RPM preview · café
Name: color-demo
Version: 1.2
Release: 3
Summary: Preview %{name}
License: MIT

%description
A %{name} sample — 日本語.

%build
printf '%s\n' '%{name} <tag> & {\rtf1}'
