const config = {
  devIndicators: false,
  poweredByHeader: false,
  ...(process.env.NEXT_STANDALONE === '1' ? { output: 'standalone' } : {}),
};

export default config;
