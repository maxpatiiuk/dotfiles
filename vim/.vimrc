" PLUGIN INDEPENDENT

" Disable start screen
set shm+=I

" Enable line numeration
set number

" Make file folding persistent
set viewoptions=folds,cursor

function! s:UseBufferDirectory()
  if &buftype ==# '' && !empty(bufname())
    let directory = expand('%:p:h')
    if isdirectory(directory)
      execute 'lcd' fnameescape(directory)
    endif
  endif
endfunction

augroup persistent_views
  autocmd!
  autocmd BufEnter * call s:UseBufferDirectory()
  autocmd BufWinLeave * if &buftype ==# '' && !empty(bufname()) | mkview | endif
  autocmd BufWinEnter * if &buftype ==# '' && !empty(bufname())
        \ | try
        \ | silent loadview
        \ | catch /^Vim\%((\a\+)\)\=:E484:/
        \ | finally
        \ | call s:UseBufferDirectory()
        \ | endtry
        \ | endif
augroup END

" Change tabSize to 2
filetype plugin indent on
set expandtab
set tabstop=2
set shiftwidth=2
set softtabstop=2

" Make Vim more useful
set nocompatible

" Provide tab-completion for file-related tasks
set path+=**

" Display matching files on tab
set wildmenu

" Optimize for fast terminal connections
set ttyfast

" Add the g flag to search/replace by default
set gdefault

" Automatically toggle case sensitivity for search
set ignorecase smartcase

" Have at least 5 characters between the cursor and screen's boundary
set scrolloff=5

" Don’t reset cursor to start of line when moving around.
set nostartofline

" Show 'invisible' characters
set list
" Set characters used to indicate 'invisible' characters
set listchars=tab:▸\
set listchars+=trail:·
set listchars+=nbsp:_

" Show current mode
set showmode

" Search wraps around the file
set wrapscan

" Live update search results
set incsearch

" Preserve undo/redo history
set undodir=~/.vim/undodir
set undofile
set history=10000
set undolevels=1000
set undoreload=10000

" Make backspace work like in a regular text editor
" (convenient when writing prose)
set backspace=indent,eol,start


" Highlight search results
set hlsearch

" Set default file encoding
set encoding=UTF-8

" Show this indicator on text wrapping
set showbreak=…

" Show vertical line past 80 chars
set colorcolumn=80

" Hard wrap text at 80 chars
set textwidth=80

" Show the filename in the window titlebar
set title

" Wrap lines between words
set linebreak

" Soft wrap beyond 80 characters
set wrap

" Map "insert single character" to the space key
noremap <space>i i_<esc>r

" Don't overwrite register when pasting over selection
vnoremap p pgvy

" Don't lose selection when indenting
vnoremap < <gv
vnoremap > >gv
vnoremap = =gv

" Synonymise uppercase variants of common commands
command W w
command Wq wq
command Q q

" Use ctrl+shift+6 as a "caps lock" toggle
" Execute 'lnoremap x X' and 'lnoremap X x' for each letter a-z.
for c in range(char2nr('A'), char2nr('Z'))
  execute 'lnoremap ' . nr2char(c+32) . ' ' . nr2char(c)
  execute 'lnoremap ' . nr2char(c) . ' ' . nr2char(c+32)
endfor

" Kill the capslock when leaving insert mode.
autocmd InsertLeave * set iminsert=0

" Turn off vim's spell checker as I have a plugin for that
set nospell


" Turn on "verymagic" for regex
nnoremap / /\v
vnoremap / /\v
cnoremap %s/ %smagic/
cnoremap \>s/ \>smagic/
nnoremap :g/ :g/\v
nnoremap :g// :g//

if has('nvim')
  " Make scroll wheel behave like in Vim
  nnoremap <ScrollWheelUp> k
  nnoremap <ScrollWheelDown> j
  vnoremap <ScrollWheelUp> k
  vnoremap <ScrollWheelDown> j
endif


" Install Plug if not installed
let s:bootstrap_plug = empty(globpath(&runtimepath, 'autoload/plug.vim'))
if s:bootstrap_plug
  let s:plug_dir = has('nvim') ? stdpath('data') . '/site' : expand('~/.vim')
  silent execute '!curl --create-dirs -fLo ' . shellescape(s:plug_dir . '/autoload/plug.vim') . ' https://raw.githubusercontent.com/junegunn/vim-plug/master/plug.vim'
  if v:shell_error
    echoerr 'Could not download vim-plug'
    finish
  endif
  autocmd VimEnter * ++once PlugInstall --sync | source $MYVIMRC
endif

" INSTALL PLUGINS
call plug#begin('~/.vim/plugged')

" Theme
Plug 'loctvl842/monokai-pro.nvim'

" Javascript syntax
Plug 'pangloss/vim-javascript'

" Json syntax
Plug 'elzr/vim-json'

" Markdown syntax
Plug 'plasticboy/vim-markdown'

" Add typescript syntax highlighting
Plug 'leafgarland/typescript-vim'

" Spell checker
Plug 'kamykn/spelunker.vim'

" Pop-up menu for spell checker
Plug 'kamykn/popup-menu.nvim'

" Highlight current search match
Plug 'PeterRincker/vim-searchlight'

call plug#end()

" PLUGIN DEPENDENT

" Set theme
syntax on
if !s:bootstrap_plug
  colorscheme monokai-pro
  hi Comment ctermfg=34
endif

" Disable folding in .md files
let g:vim_markdown_folding_disabled = 1

" Disable syntax conceal
set conceallevel=0
let g:vim_markdown_conceal=0
let g:vim_markdown_conceal_code_blocks=0
let g:vim_json_syntax_conceal=0

" Enable yaml front matter in .md files
let g:vim_markdown_frontmatter = 1

" Enable json front matter in .md files
let g:vim_markdown_json_frontmatter = 1

" Disable vim_markdown's key mappings
let g:vim_markdown_no_default_key_mappings = 1

" Print `#` in markdown headings in red
autocmd FileType markdown highlight mkdHeading cterm=none ctermfg=9

" Print markdown headings in orange
autocmd FileType markdown highlight htmlH1 cterm=none ctermfg=220

" Enable spell checker on read only files
let g:enable_spelunker_vim_on_readonly = 1

" Use native spelling instead of Spelunker for files over 40 KiB
augroup LargeFile
  autocmd!
  autocmd BufReadPre * call s:DetectLargeFile(expand('<afile>'))
  autocmd BufEnter,WinEnter * let &l:spell = get(b:, 'use_builtin_spell', 0)
augroup END

function! s:DetectLargeFile(filename)
  let size = getfsize(a:filename)
  let b:use_builtin_spell = size > 40 * 1024 || size == -2
  if b:use_builtin_spell
    let b:enable_spelunker_vim = 0
  endif
endfunction

" Make `listchars` grey instead of red
highlight SpecialKey ctermfg=DarkGrey ctermbg=black guifg=grey70 guibg=black
