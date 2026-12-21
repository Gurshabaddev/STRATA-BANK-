FROM ubuntu:24.04 AS build
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    build-essential ninja-build cmake git curl ca-certificates zip unzip tar pkg-config \
    autoconf autoconf-archive automake libtool libtool-bin bison flex perl python3 \
    linux-libc-dev && rm -rf /var/lib/apt/lists/*
ENV VCPKG_ROOT=/opt/vcpkg VCPKG_DISABLE_METRICS=1 VCPKG_MAX_CONCURRENCY=3
RUN git init "$VCPKG_ROOT" && cd "$VCPKG_ROOT" && git remote add origin https://github.com/microsoft/vcpkg && git fetch --depth=1 origin 9818f30a97c7d9a6e00fc86708cd065773d16ec8 && git checkout FETCH_HEAD && ./bootstrap-vcpkg.sh -disableMetrics
WORKDIR /src
COPY vcpkg.json .
RUN "$VCPKG_ROOT/vcpkg" install --clean-after-build
COPY CMakeLists.txt .
COPY services services
COPY tests/security.cpp tests/
RUN cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_TOOLCHAIN_FILE=$VCPKG_ROOT/scripts/buildsystems/vcpkg.cmake -DVCPKG_INSTALLED_DIR=/src/vcpkg_installed -DVCPKG_MANIFEST_INSTALL=OFF && cmake --build build -j2 && ctest --test-dir build --output-on-failure
FROM ubuntu:24.04
RUN apt-get update && apt-get install -y curl ca-certificates libstdc++6 && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/build/api /src/build/worker /usr/local/bin/
RUN set -eu; for file in /usr/local/bin/api /usr/local/bin/worker; do ldd "$file" > /tmp/dependencies; if grep -q "not found" /tmp/dependencies; then cat /tmp/dependencies; exit 1; fi; done
USER 10001
CMD ["api"]
