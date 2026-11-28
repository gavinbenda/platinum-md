module.exports = {
  content: ['./src/renderer/**/*.{vue,js,html}', './src/index.ejs'],
  theme: {
    extend: {
      animation: {
        shimmer: 'shimmer 2s infinite linear',
        'spin-slow': 'spin-slow 15s linear infinite',
        'spin-fast': 'spin-fast 1s linear infinite',
        'height-bounce': 'height-bounce 0.8s ease-in-out infinite',
        'md-bob': 'md-bob 1.6s ease-in-out infinite',
        'md-float': 'md-float 6s ease-in-out infinite'
      },
      keyframes: {
        shimmer: {
          '0%': { transform: 'translateX(-200%)' },
          '100%': { transform: 'translateX(200%)' }
        },
        'spin-slow': {
          '0%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(360deg)' }
        },
        'spin-fast': {
          '0%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(360deg)' }
        },
        'md-bob': {
          '0%, 100%': { transform: 'translateY(0) rotate(0deg)' },
          '50%': { transform: 'translateY(-3px) rotate(-3deg)' }
        },
        'md-float': {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-6px)' }
        },
        'height-bounce': {
          '0%, 100%': { height: '2px', opacity: '0.3' },
          '50%': { height: '8px', opacity: '1' }
        }
      }
    }
  },
  corePlugins: {
    preflight: false
  },
  plugins: []
}
