function isAllowedDeepLUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      ["api.deepl.com", "api-free.deepl.com"].includes(url.hostname) &&
      ["/v2/usage", "/v2/translate"].includes(url.pathname)
    );
  } catch {
    return false;
  }
}

module.exports = { isAllowedDeepLUrl };
