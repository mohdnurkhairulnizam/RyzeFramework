# syntax=docker/dockerfile:1
FROM mcr.microsoft.com/windows/servercore:ltsc2022

SHELL ["powershell", "-NoProfile", "-NonInteractive", "-Command"]

ARG NODE_VERSION=20.20.2
ARG NODE_SHA256=dc3700fdd57a63eedb8fd7e3c7baaa32e6a740a1b904167ff4204bc68ed8bf77
ENV NODE_VERSION=$NODE_VERSION
ENV NODE_SHA256=$NODE_SHA256

RUN $ErrorActionPreference = 'Stop'; `
    $archive = "node-v$env:NODE_VERSION-win-x64.zip"; `
    $url = "https://nodejs.org/dist/v$env:NODE_VERSION/$archive"; `
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile C:\node.zip; `
    $actual = (Get-FileHash C:\node.zip -Algorithm SHA256).Hash.ToLowerInvariant(); `
    if ($actual -ne $env:NODE_SHA256.ToLowerInvariant()) { throw "Node archive SHA-256 mismatch: $actual" }; `
    Expand-Archive -Path C:\node.zip -DestinationPath C:\node-expanded; `
    Move-Item -Path "C:\node-expanded\node-v$env:NODE_VERSION-win-x64" -Destination C:\node; `
    Remove-Item -Recurse -Force C:\node-expanded, C:\node.zip

ENV PATH="C:\node;C:\Windows\System32;C:\Windows"
USER ContainerUser
ENTRYPOINT ["C:\\node\\node.exe"]
