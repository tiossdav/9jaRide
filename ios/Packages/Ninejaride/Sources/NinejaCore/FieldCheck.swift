/// The state of the live check of a number (NIN, LASDRI, licence) against other drivers' numbers, shown at the end of an input box:
/// a spinner while it asks, a green tick when the number is free, a red cross when it is taken. The same three states as Android and the website.
public enum FieldCheck: Equatable, Sendable {
    case checking, ok, taken
}
