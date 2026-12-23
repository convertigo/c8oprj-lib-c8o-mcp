import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.mozilla.javascript.BaseFunction;
import org.mozilla.javascript.CompilerEnvirons;
import org.mozilla.javascript.Context;
import org.mozilla.javascript.Parser;
import org.mozilla.javascript.Scriptable;
import org.mozilla.javascript.ast.AstRoot;
import org.mozilla.javascript.ast.RegExpLiteral;

/**
 * The engine's JavaScript is Rhino, not Node: a regular expression Node accepts can be refused by Rhino ("invalid range in
 * character class" for a /[\u00C0-\u024F]/i, measured 23/12), and the files of this library run only in Rhino.
 *
 * regex <root> <file>...: compiles every regular expression literal of each file with Rhino, as the engine evaluates it.
 * run <root> <script>...: runs each test script in Rhino, with load(file) (relative to root) and ROOT defined.
 * Exits 1 with the failures on stderr.
 */
public class RhinoRound {
    /** The character classes of a regular expression source: each [...] with its escapes, nested ones included once. */
    static List<String> classesOf(String source) {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < source.length(); i++) {
            char c = source.charAt(i);
            if (c == '\\') {
                i++;
            } else if (c == '[') {
                int j = i + 1;
                if (j < source.length() && source.charAt(j) == '^') {
                    j++;
                }
                if (j < source.length() && source.charAt(j) == ']') {
                    j++;
                }
                while (j < source.length() && source.charAt(j) != ']') {
                    if (source.charAt(j) == '\\') {
                        j++;
                    }
                    j++;
                }
                if (j < source.length()) {
                    out.add(source.substring(i, j + 1));
                    i = j;
                }
            }
        }
        return out;
    }

    public static void main(String[] args) throws Exception {
        Path root = Path.of(args[1]);
        List<String> failures = new ArrayList<>();
        try (Context cx = Context.enter()) {
            cx.setLanguageVersion(Context.VERSION_ES6);
            Scriptable scope = cx.initStandardObjects();
            scope.put("SAMPLE", scope, "aZ09 _-.:;,'\"/\\()[]{}|*+?^$@#%&=<>!~` \u00e9\u00c9\u2019\u017f\u0130\u212a\n\tend");
            if (args[0].equals("regex")) {
                int count = 0;
                for (int i = 2; i < args.length; i++) {
                    String file = args[i];
                    CompilerEnvirons env = new CompilerEnvirons();
                    env.setLanguageVersion(Context.VERSION_ES6);
                    env.setRecordingComments(false);
                    AstRoot ast = new Parser(env).parse(Files.readString(root.resolve(file)), file, 1);
                    List<RegExpLiteral> found = new ArrayList<>();
                    ast.visit(node -> {
                        if (node instanceof RegExpLiteral) {
                            found.add((RegExpLiteral) node);
                        }
                        return true;
                    });
                    for (RegExpLiteral literal : found) {
                        String flags = literal.getFlags() == null ? "" : literal.getFlags();
                        String source = "/" + literal.getValue() + "/" + flags;
                        count++;
                        // Rhino builds a character class the first time a match reaches it: each class is also tried
                        // alone, on a text it scans, with the flags of the expression.
                        List<String> tries = new ArrayList<>();
                        tries.add("(" + source + ").test('')");
                        tries.add("(" + source + ").test(SAMPLE)");
                        for (String cls : classesOf(literal.getValue())) {
                            tries.add("(/" + cls + "/" + flags.replace("g", "").replace("y", "") + ").test(SAMPLE)");
                        }
                        for (String attempt : tries) {
                            try {
                                cx.evaluateString(scope, attempt, file, literal.getLineno(), null);
                            } catch (Exception e) {
                                failures.add(file + ":" + literal.getLineno() + " " + source + " -> " + e.getMessage());
                                break;
                            }
                        }
                    }
                }
                System.out.println("regex literals compiled: " + count);
            } else {
                for (int i = 2; i < args.length; i++) {
                    String file = args[i];
                    // a fresh scope for each script: a script may replace java or Packages by fakes
                    Scriptable own = cx.initStandardObjects();
                    own.put("ROOT", own, root.toString());
                    own.put("load", own, new BaseFunction() {
                        @Override
                        public Object call(Context c, Scriptable s, Scriptable thisObj, Object[] a) {
                            String loaded = Context.toString(a[0]);
                            try {
                                return c.evaluateString(own, Files.readString(root.resolve(loaded)), loaded, 1, null);
                            } catch (java.io.IOException e) {
                                throw new RuntimeException(e);
                            }
                        }
                    });
                    try {
                        Object out = cx.evaluateString(own, Files.readString(root.resolve(file)), file, 1, null);
                        System.out.println("PASS " + file + (out instanceof CharSequence ? " " + out : ""));
                    } catch (Exception e) {
                        failures.add(file + " -> " + e.getMessage());
                    }
                }
            }
        }
        if (!failures.isEmpty()) {
            failures.forEach(System.err::println);
            System.exit(1);
        }
    }
}
