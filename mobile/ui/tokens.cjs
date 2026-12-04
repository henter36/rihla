// Design tokens — docs/ux/RIHLA_UX_REDESIGN_v2_ar.md §2. Single source for screens and tests.
const color={
 bg:'#F6F3EE',surface:'#FFFFFF',header:'#0F3D39',primary:'#0F5A52',primaryPressed:'#0B3F3A',primarySoft:'#E4EFEC',
 accent:'#E9B872',onAccent:'#0F3D39',text:'#1C2B29',muted:'#5C6B68',subtle:'#6B7774',border:'#E6E0D6',divider:'#EFEAE1',
 onHeader:'#FFFFFF',onHeaderMuted:'#BFD8D3',badge:'#C2410C',onBadge:'#FFFFFF',
 successBg:'#E3F1E7',successFg:'#1E6B3A',warnBg:'#FFF1DC',warnFg:'#8A5A0B',dangerBg:'#FBEDEB',dangerFg:'#8A2A1E',
};
const font={regular:'IBMPlexSansArabic_400Regular',medium:'IBMPlexSansArabic_500Medium',semibold:'IBMPlexSansArabic_600SemiBold',bold:'IBMPlexSansArabic_700Bold'};
const size={xs:11,sm:13,md:15,lg:17,xl:22,xxl:28};
const radius={card:14,hero:18,control:10,pill:999};
const space={xs:4,sm:8,md:12,lg:16,xl:22};
const touch={min:44,tab:52};
// Text/background pairs that must meet WCAG AA 4.5:1 (checked in tests/ui-tokens.test.mjs).
const contrastPairs=[
 ['text','bg'],['text','surface'],['muted','bg'],['muted','surface'],['subtle','surface'],['primary','surface'],['primary','primarySoft'],
 ['onHeader','header'],['onHeaderMuted','header'],['onAccent','accent'],['onBadge','badge'],
 ['successFg','successBg'],['warnFg','warnBg'],['dangerFg','dangerBg'],['onHeader','primary'],
];
module.exports={color,font,size,radius,space,touch,contrastPairs};
